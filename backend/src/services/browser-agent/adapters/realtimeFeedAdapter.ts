import { ClaimAdapter } from './types';

// Matches claims about live feeds, streaming, activity timelines, realtime data.
const REALTIME_HINT = /\b(live|stream|feed|activity|timeline|realtime)\b/i;

export const realtimeFeedAdapter: ClaimAdapter = {
  id: 'realtime-feed',
  confidence: 0.75,

  matchesClaim(claim) {
    return REALTIME_HINT.test(`${claim.claim} ${claim.passCondition}`);
  },

  claimHints(claim) {
    if (!REALTIME_HINT.test(`${claim.claim} ${claim.passCondition}`)) return [];
    return ['Prioritize wait-and-observe windows and connection probes before terminal verdicts.'];
  },

  deterministicProbes(baseUrl) {
    return [
      { kind: 'http', method: 'GET', url: `${baseUrl.replace(/\/+$/, '')}/feed`, note: 'Feed route probe' },
      { kind: 'http', method: 'GET', url: `${baseUrl.replace(/\/+$/, '')}/activity`, note: 'Activity route probe' },
    ];
  },

  investigatorDirective() {
    return null;
  },

  requiredProofArtifacts() {
    return null;
  },
};
