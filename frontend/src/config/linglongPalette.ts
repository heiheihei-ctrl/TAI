import { getConfiguredDeploymentBrand } from './deploymentBrand';
import {
  isAllowedForLinglongPalette,
  isAllowedNodeKeyForLinglongPalette,
} from './internationalEditionNodes';
import type { NodeConfig } from '@/services/nodeConfigService';

export function isLinglongRestrictedPalette(): boolean {
  return getConfiguredDeploymentBrand() === 'linglong';
}

export function shouldHideNodeForDeploymentPalette(
  nodeKey?: string | null,
  config?: Partial<NodeConfig> | null,
  creditsPerCall = 0,
): boolean {
  if (!isLinglongRestrictedPalette()) return false;
  return config
    ? !isAllowedForLinglongPalette(config)
    : !isAllowedNodeKeyForLinglongPalette(nodeKey, creditsPerCall);
}
