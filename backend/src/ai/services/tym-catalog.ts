import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';

// Keep workflow IDs stable across the two independently authenticated TYM sites.
export const tymOrigin = () => process.env.TYM_SITE === 'global'
  ? 'https://www.tokentym.com' : 'https://token.tym.com.cn';

const globalIds = new Map([
  ['doubao-seedream-5-0-pro-260628', 'dola-seedream-5-0-pro-260628'],
  ['doubao-seedream-4-5-251128', 'seedream-4-5-251128'],
  ['doubao-seedance-2-0-260128', 'dreamina-seedance-2-0-260128'],
  ['doubao-seedance-2-5-260628', 'dreamina-seedance-2-5-260628'],
]);

export function tymModelId(id: string) {
  if (id === 'kimi-3.1' || id === 'kimi-3.1-video') return 'kimi-k3.1-pro';
  return process.env.TYM_SITE === 'global' ? globalIds.get(id) ?? id : id;
}

const TOOLS = new Set([
  'textPrompt', 'textNote', 'image', 'video', 'camera', 'imageGrid', 'imageSplit',
  'imageCompress', 'videoFrameExtract', 'videoCompose', 'videoToGif', 'audioUpload',
]);

const GROUPS = [
  ['textChat', 'input', [
    ['deepseek-v4-pro-0813', 'DeepSeek V4 Pro'],
    ['glm-5.2', 'GLM 5.2'],
  ]],
  ['seedream5Pro', 'image', [['doubao-seedream-5-0-pro-260628', 'Seedream 5.0 Pro']]],
  ['seedream5', 'image', [['doubao-seedream-4-5-251128', 'Seedream 4.5']]],
  ['gptImage2', 'image', [
    ['gpt-image-2.6-sunburst', 'GPT Image 2.6 Sunburst'],
    ['gpt-image-2.6-flare', 'GPT Image 2.6 Flare'],
    ['glm-5.3', 'GLM 5.3'],
    ['kimi-3.1', 'Kimi 3.1'],
  ]],
  ['nano2', 'image', [['gemini-nano-banana-2.1', 'Nano Banana 2.1']]],
  ['doubaoVideo', 'video', [
    ['MiniMax-H3', 'MiniMax H3'],
    ['kimi-3.1-video', 'Kimi 3.1'],
    ['doubao-seedance-2-5-260628', 'Seedance 2.5'],
    ['doubao-seedance-2-0-260128', 'Seedance 2.0'],
  ]],
] as const;

type Config = {
  nodeKey: string;
  creditsPerCall?: number;
  status?: string;
  serviceType?: string | null;
};

// A catalog entry alone does not establish support for a media endpoint.
const pendingMedia = new Set(['glm-5.3', 'kimi-3.1', 'kimi-3.1-video']);

export function buildTymNodes(configs: Config[], enabled: Set<string>, unreachable = new Set<string>()) {
  const nodes = GROUPS.map(([nodeKey, category, models], sortOrder) => {
    const base = configs.find((config) => config.nodeKey === nodeKey);
    const tymModels = models.map(([id, label]) => pendingMedia.has(id) ? {
      id, label, enabled: false, canGenerate: false, reason: 'unverified',
    } : ({
      id, label, enabled: enabled.has(id),
      canGenerate: enabled.has(id) && !unreachable.has(id),
      ...(unreachable.has(id) ? { reason: 'unreachable' } : {}),
    }));
    const primary = tymModels.find((item) => item.enabled) ?? tymModels[0];
    return {
      nodeKey, category, sortOrder,
      nameEn: primary.label,
      nameZh: '天亿马',
      configSummary: primary.id,
      creditsPerCall: base?.creditsPerCall,
      serviceType: base?.serviceType,
      status: base?.status ?? 'normal',
      metadata: { flowNodeType: nodeKey, tymModels },
    };
  });
  return [...nodes, ...configs.filter((item) => TOOLS.has(item.nodeKey))];
}

const CACHE_MS = 300_000;
const RETRY_MS = 30_000;
type Group = 'TYM' | 'TYM_SD_T' | 'TYM_OFFICIAL';
type CatalogResult = { models: Set<string>; unreachable: boolean; hasSnapshot?: boolean };
type CatalogCache = {
  key: string;
  result: CatalogResult;
  expiresAt: number;
  pending?: Promise<CatalogResult>;
};
const cache = new Map<string, CatalogCache>();
const knownIds = new Set<string>(GROUPS.flatMap(([, , models]) => models.map(([id]) => id)));

function groupFor(id: string): Group {
  if (id.startsWith('doubao-seedance-')) return 'TYM_SD_T';
  if (id.startsWith('gpt-image-') || id === 'gemini-nano-banana-2.1') return 'TYM_OFFICIAL';
  return 'TYM';
}

function credential(preferred: Group) {
  // Preserve single-key deployments. Never retry a rejected dedicated key on another group.
  const group = process.env[preferred + '_API_KEY']?.trim() ? preferred : 'TYM';
  return { group, key: process.env[group + '_API_KEY']?.trim() };
}

async function loadTymModels(entry: CatalogCache) {
  try {
    const response = await fetch(tymOrigin() + '/v1/models', {
      headers: { Authorization: 'Bearer ' + entry.key },
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    });
    if (response.status === 401 || response.status === 403) {
      entry.result = { models: new Set(), unreachable: false };
      entry.expiresAt = Date.now() + RETRY_MS;
      return entry.result;
    }
    if (!response.ok) throw new Error('TYM model list unavailable');
    const body: { data: { id: string }[] } = await response.json();
    const available = new Set(body.data.map((model) => model.id));
    entry.result = { models: new Set([...knownIds].filter((id) => available.has(tymModelId(id)))), unreachable: false, hasSnapshot: true };
    entry.expiresAt = Date.now() + CACHE_MS;
  } catch {
    // A snapshot can only enable canvas editing. It never authorizes a submission.
    entry.result = { ...entry.result, unreachable: true };
    entry.expiresAt = Date.now() + RETRY_MS;
  }
  return entry.result;
}

async function enabledTymModels(group: Group, key: string) {
  const configured = process.env[group + '_ENABLED_MODELS']?.trim();
  if (configured) {
    const ids = new Set(configured.split(',').map((id) => id.trim()));
    if (ids.has('kimi-k3.1-pro')) {
      ids.add('kimi-3.1');
      ids.add('kimi-3.1-video');
    }
    return { models: ids, unreachable: false };
  }
  const cacheKey = tymOrigin() + '/' + group;
  let entry = cache.get(cacheKey);
  if (!entry || entry.key !== key) {
    const snapshot = process.env[group + '_LAST_KNOWN_MODELS']?.trim();
    const models = new Set((snapshot ?? '').split(',').map((id) => id.trim()).filter(Boolean));
    entry = { key, result: { models, hasSnapshot: !!snapshot, unreachable: true }, expiresAt: 0 };
    cache.set(cacheKey, entry);
  }
  if (Date.now() < entry.expiresAt) return entry.result;
  const current = entry;
  current.pending ??= loadTymModels(current).finally(() => { current.pending = undefined; });
  return current.pending;
}

export async function tymNodeConfigs(configs: Config[]) {
  const enabled = new Set<string>();
  const unreachable = new Set<string>();
  const groups = new Map<Group, string>();
  for (const id of knownIds) {
    const { group, key } = credential(groupFor(id));
    if (key) groups.set(group, key);
  }
  await Promise.all([...groups].map(async ([group, key]) => {
    const result = await enabledTymModels(group, key);
    for (const id of knownIds) {
      if (credential(groupFor(id)).group !== group) continue;
      if (result.models.has(id)) enabled.add(id);
      if (result.unreachable && (!result.hasSnapshot || result.models.has(id))) unreachable.add(id);
    }
  }));
  return buildTymNodes(configs, enabled, unreachable);
}

// Poll submitted jobs with their original group even if its catalog is temporarily unavailable.
export function tymVideoPollingKey(route: 'seedance' | 'h3' | 'kimi') {
  const { key } = credential(route === 'seedance' ? 'TYM_SD_T' : 'TYM');
  if (!key) throw new ServiceUnavailableException('天亿马视频密钥未配置');
  return key;
}

export async function assertTymModelEnabled(id: string) {
  if (pendingMedia.has(id)) {
    throw new ServiceUnavailableException('天亿马尚未确认该模型的媒体生成接口，已暂停提交');
  }
  const { group, key } = credential(groupFor(id));
  if (!key) throw new ServiceUnavailableException('天亿马模型密钥未配置');
  if (!knownIds.has(id)) throw new ForbiddenException('当前天亿马密钥未开通该模型');
  const result = await enabledTymModels(group, key);
  if (result.unreachable) throw new ServiceUnavailableException('暂时无法连接天亿马获取模型列表，请稍后重试');
  if (!result.models.has(id)) throw new ForbiddenException('当前天亿马密钥未开通该模型');
  return key;
}
