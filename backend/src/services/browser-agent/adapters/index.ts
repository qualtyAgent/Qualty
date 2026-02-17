import { PreflightReport } from '../types';
import { gitStyleAdapter } from './gitStyleAdapter';
import { realtimeFeedAdapter } from './realtimeFeedAdapter';
import { tokenAuthApiAdapter } from './tokenAuthApiAdapter';
import { ClaimAdapter } from './types';

const ADAPTERS: ClaimAdapter[] = [gitStyleAdapter, realtimeFeedAdapter, tokenAuthApiAdapter];

export function pickAdapter(baseUrl: string, preflight: PreflightReport): ClaimAdapter | null {
  const parsed = new URL(baseUrl);
  const matching = ADAPTERS.filter((adapter) => adapter.matches(parsed, preflight));
  if (matching.length === 0) return null;
  matching.sort((a, b) => b.confidence - a.confidence);
  return matching[0];
}

export function getAdapters(): ClaimAdapter[] {
  return ADAPTERS;
}

export type { ClaimAdapter } from './types';
