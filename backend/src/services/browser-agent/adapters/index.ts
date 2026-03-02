import { ExtractedClaim } from '../types';
import { gitStyleAdapter } from './gitStyleAdapter';
import { launchpadAdapter } from './launchpadAdapter';
import { realtimeFeedAdapter } from './realtimeFeedAdapter';
import { tokenAuthApiAdapter } from './tokenAuthApiAdapter';
import { ClaimAdapter } from './types';

// All registered adapters. Order doesn't matter — selection is by confidence score.
const ADAPTERS: ClaimAdapter[] = [launchpadAdapter, gitStyleAdapter, realtimeFeedAdapter, tokenAuthApiAdapter];

/**
 * Select the best adapter for a single claim based on claim text + pass condition.
 * Each claim gets its own adapter (or none). When multiple adapters match,
 * the one with the highest confidence wins.
 */
export function pickAdapterForClaim(claim: ExtractedClaim): ClaimAdapter | null {
  const matching = ADAPTERS.filter((a) => a.matchesClaim(claim));
  if (matching.length === 0) return null;
  // Sort descending by confidence — highest confidence adapter wins
  matching.sort((a, b) => b.confidence - a.confidence);
  return matching[0];
}

export function getAdapters(): ClaimAdapter[] {
  return ADAPTERS;
}

export type { ClaimAdapter } from './types';
