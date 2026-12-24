import { ServiceUnavailableException } from '@nestjs/common';
import { assertTymModelEnabled, tymOrigin } from './tym-catalog';

const TYM_TEXT_MODELS = ['deepseek-v4-pro-0813', 'glm-5.2'] as const;
type TymTextModel = (typeof TYM_TEXT_MODELS)[number];

export function isTymTextModel(model: unknown): model is TymTextModel {
  return TYM_TEXT_MODELS.some((candidate) => candidate === model);
}

export async function generateTymText(model: TymTextModel, prompt: string) {
  const apiKey = await assertTymModelEnabled(model);

  const response = await fetch(tymOrigin() + '/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], temperature: 0.7 }),
    signal: AbortSignal.timeout(120_000),
  }).catch(() => {
    throw new ServiceUnavailableException('天亿马文本接口请求失败');
  });
  if (!response.ok) {
    throw new ServiceUnavailableException(`天亿马文本接口返回 HTTP ${response.status}`);
  }

  const data: { choices?: Array<{ message?: { content?: unknown } }> } =
    await response.json().catch(() => ({}));
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new ServiceUnavailableException('天亿马文本接口返回空内容');
  }
  return { text: content.trim() };
}
