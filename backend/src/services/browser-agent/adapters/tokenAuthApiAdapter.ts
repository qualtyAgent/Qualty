import { ClaimAdapter } from './types';

const AUTH_API_HINT = /\b(api|token|oauth|auth|bearer|key)\b/i;

export const tokenAuthApiAdapter: ClaimAdapter = {
  id: 'token-auth-api',
  confidence: 0.7,
  matches(_url, preflight) {
    const links = [...preflight.navLinks, ...preflight.footerLinks].join(' ');
    const auth = preflight.authHints.join(' ');
    return AUTH_API_HINT.test(links) || AUTH_API_HINT.test(auth);
  },
  claimHints(claim) {
    if (!AUTH_API_HINT.test(`${claim.claim} ${claim.pass_condition}`)) return [];
    return ['Probe endpoint behavior with and without auth headers to separate auth-required vs not-found paths.'];
  },
  deterministicProbes(baseUrl) {
    return [
      { kind: 'http', method: 'GET', url: `${baseUrl.replace(/\/+$/, '')}/api`, note: 'API root probe' },
      { kind: 'http', method: 'GET', url: `${baseUrl.replace(/\/+$/, '')}/api/v1`, note: 'Versioned API probe' },
    ];
  },
};
