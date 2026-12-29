import { BadGatewayException, BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { downloadGptImage2Input } from './tym-image-input';
import { getDeploymentBrand } from '../../config/deployment-brand';
import { assertTymModelEnabled, tymModelId, tymOrigin } from './tym-catalog';

const NANO_BANANA_MODEL = 'gemini-nano-banana-2.1';
const GPT_IMAGE_MODELS = ['gpt-image-2.6-sunburst', 'gpt-image-2.6-flare', 'glm-5.3', 'kimi-3.1'] as const;
const SEEDREAM_MODELS = ['doubao-seedream-5-0-pro-260628', 'doubao-seedream-4-5-251128'] as const;
const IMAGE_DATA_URL = /^data:(image\/[\w.+-]+);base64,(.+)$/s;

type ImageRequest = {
  model: string;
  prompt: string;
  imageUrls?: string[];
  maskUrl?: string;
  imageSize?: string;
  aspectRatio?: string;
};

type ImageResponse = {
  candidates?: Array<{
    content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> };
  }>;
  data?: Array<{ url?: string; b64_json?: string }>;
};

export function isTymImageModel(model: unknown) {
  return model === NANO_BANANA_MODEL ||
    GPT_IMAGE_MODELS.some((entry) => entry === model) ||
    SEEDREAM_MODELS.some((entry) => entry === model);
}

export function resolveTymImageModel(provider: string, model?: string): string | undefined {
  if (model === 'glm-5.3' || model === 'kimi-3.1') {
    if (getDeploymentBrand() !== 'linglong') throw new BadRequestException('仅限玲珑节点');
    return model;
  }
  if (getDeploymentBrand() !== 'linglong') return undefined;
  if (provider === 'seedream5') return SEEDREAM_MODELS[1];
  if (provider === 'seedream5Pro') return SEEDREAM_MODELS[0];
  if (model?.includes('gpt-image-2.5')) throw new ServiceUnavailableException('玲珑未开通 GPT Image 2.5');
  if (GPT_IMAGE_MODELS.some((entry) => entry === model)) return model;
  if (model?.includes('gpt-image-2')) return GPT_IMAGE_MODELS[1];
  return provider === 'nano2' ? NANO_BANANA_MODEL : undefined;
}

function buildGeminiPayload(request: ImageRequest) {
  const images = (request.imageUrls ?? []).map((url) => {
    const match = IMAGE_DATA_URL.exec(url);
    return match
      ? { inlineData: { mimeType: match[1], data: match[2] } }
      : { fileData: { fileUri: url } };
  });
  return {
    contents: [{ role: 'user', parts: [{ text: request.prompt }, ...images] }],
    generationConfig: {
      responseModalities: ['TEXT', 'IMAGE'],
      imageConfig: { aspectRatio: request.aspectRatio, imageSize: request.imageSize },
    },
  };
}

async function buildGptPayload(request: ImageRequest) {
  const [width, height] = (request.aspectRatio || '1:1').split(/[:x]/).map(Number);
  const size = width > height ? '1536x1024' : height > width ? '1024x1536' : '1024x1024';
  const payload = { model: request.model, prompt: request.prompt, n: 1, size };
  const images = request.imageUrls ?? [];
  if (!images.length) {
    if (request.maskUrl) throw new BadRequestException('请提供蒙版对应的参考图');
    return payload;
  }
  if (images.length > 16) throw new BadRequestException('参考图最多支持 16 张');
  const form = new FormData();
  for (const [name, value] of Object.entries(payload)) form.append(name, String(value));
  const budget = { remaining: 50 * 1024 * 1024 };
  for (const [index, url] of images.entries()) {
    const file = await downloadGptImage2Input(url, `参考图 ${index + 1}`, budget);
    form.append(images.length === 1 ? 'image' : 'image[]', file.blob, `image-${index}.${file.extension}`);
  }
  if (request.maskUrl) {
    const mask = await downloadGptImage2Input(request.maskUrl, '蒙版', budget);
    form.append('mask', mask.blob, `mask.${mask.extension}`);
  }
  return form;
}

function extractImage(data: ImageResponse) {
  const parts = data.candidates?.flatMap((entry) => entry.content?.parts ?? []) ?? [];
  const inlineImage = parts.find((part) => part.inlineData?.data)?.inlineData;
  if (inlineImage?.data) {
    return { imageData: `data:${inlineImage.mimeType || 'image/png'};base64,${inlineImage.data}` };
  }
  const image = data.data?.[0];
  const url = image?.url;
  if (url && IMAGE_DATA_URL.test(url)) return { imageData: url };
  if (url?.startsWith('https://')) return { imageUrl: url };
  if (image?.b64_json) return { imageData: image.b64_json };
  throw new BadGatewayException('天亿马生成接口返回空图片');
}

export async function generateTymImage(request: ImageRequest) {
  if (!isTymImageModel(request.model)) throw new BadRequestException('请使用天亿马图片模型');
  const apiKey = await assertTymModelEnabled(request.model);
  if ((request.model === 'glm-5.3' || request.model === 'kimi-3.1') && getDeploymentBrand() !== 'linglong') {
    throw new BadRequestException('仅限玲珑节点');
  }
  const isGemini = request.model === NANO_BANANA_MODEL;
  const isSeedream = SEEDREAM_MODELS.some((model) => model === request.model);
  const url = new URL(
    isGemini
      ? `/v1beta/models/${NANO_BANANA_MODEL}:generateContent`
      : isSeedream ? '/api/v3/images/generations'
      : request.imageUrls?.length ? '/v1/images/edits' : '/v1/images/generations',
    tymOrigin(),
  );
  if (isGemini) url.searchParams.set('key', apiKey);
  const payload = isGemini
    ? buildGeminiPayload(request)
    : isSeedream
    ? {
        model: tymModelId(request.model),
        prompt: request.prompt,
        size: request.imageSize || '2K',
        image: request.imageUrls?.length === 1 ? request.imageUrls[0] : request.imageUrls,
        response_format: 'url',
        watermark: false,
      }
    : await buildGptPayload({ ...request, model: tymModelId(request.model) });

  const response = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    headers: {
      ...(payload instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(!isGemini ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    body: payload instanceof FormData ? payload : JSON.stringify(payload),
    signal: AbortSignal.timeout(180_000),
  }).catch(() => {
    throw new BadGatewayException('天亿马图片接口请求失败');
  });
  if (!response.ok) throw new BadGatewayException(`天亿马图片接口返回 HTTP ${response.status}`);
  return extractImage(await response.json());
}
