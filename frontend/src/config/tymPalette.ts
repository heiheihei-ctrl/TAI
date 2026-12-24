import type { NodeConfig } from '@/services/nodeConfigService';

type TymModel = { id: string; label: string; enabled: boolean; reason?: 'unreachable' };

function modelDefaults(key: string, id: string) {
  if (key === 'textChat') return { linglongTextModel: id };
  if (key === 'gptImage2') return { linglongImageModel: id };
  if (key !== 'doubaoVideo') return { model: id };
  const h3 = id === 'MiniMax-H3';
  const vendor = h3 ? 'tym-h3' : 'tym';
  return {
    linglongVideoModel: h3 ? 'minimax-h3' : 'seedance',
    seedanceModel: id.includes('2-5-') ? 'seedance-2.5' : 'seedance-2.0',
    resolution: h3 ? '768P' : '720P',
    clipDuration: 5,
    vendorKey: vendor,
    platformKey: vendor,
  };
}

// Expand only for display. The runtime and saved workflows still use canonical node types.
export function expandTymCards(config: NodeConfig): NodeConfig[] {
  const models: TymModel[] | undefined = config.metadata?.tymModels;
  if (!Array.isArray(models)) return [config];
  return models.map(({ id, label, enabled, reason }) => ({
    ...config,
    nameEn: label,
    nameZh: '天亿马',
    configSummary: id,
    status: enabled ? config.status : 'coming_soon',
    metadata: {
      ...config.metadata,
      tymId: id,
      tymUnavailable: !enabled,
      tymReason: reason,
      defaultData: modelDefaults(config.nodeKey, id),
    },
  }));
}
