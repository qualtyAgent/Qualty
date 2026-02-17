import { ClaimAdapter } from './types';

const REALTIME_HINT = /\b(live|stream|feed|activity|timeline|realtime)\b/i;

export const realtimeFeedAdapter: ClaimAdapter = {
  id: 'realtime-feed',
  confidence: 0.75,
  matches(_url, preflight) {
    const links = [...preflight.navLinks, ...preflight.footerLinks].join(' ');
    return REALTIME_HINT.test(links);
  },
  claimHints(claim) {
    if (!REALTIME_HINT.test(`${claim.claim} ${claim.pass_condition}`)) return [];
    return ['Prioritize wait-and-observe windows and connection probes before terminal verdicts.'];
  },
  deterministicProbes(baseUrl) {
    return [
      { kind: 'http', method: 'GET', url: `${baseUrl.replace(/\/+$/, '')}/feed`, note: 'Feed route probe' },
      { kind: 'http', method: 'GET', url: `${baseUrl.replace(/\/+$/, '')}/activity`, note: 'Activity route probe' },
    ];
  },
};
