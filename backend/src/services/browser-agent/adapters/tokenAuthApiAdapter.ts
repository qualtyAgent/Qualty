import { ClaimAdapter } from './types';

// Matches claims about APIs, authentication, tokens, OAuth, bearer keys.
const AUTH_API_HINT = /\b(api|token|oauth|auth|bearer|key)\b/i;

export const tokenAuthApiAdapter: ClaimAdapter = {
  id: 'token-auth-api',
  confidence: 0.7,

  matchesClaim(claim) {
    return AUTH_API_HINT.test(`${claim.claim} ${claim.passCondition}`);
  },

  claimHints(claim) {
    if (!AUTH_API_HINT.test(`${claim.claim} ${claim.passCondition}`)) return [];
    return ['Probe endpoint behavior with and without auth headers to separate auth-required vs not-found paths.'];
  },

  deterministicProbes(baseUrl) {
    return [
      { kind: 'http', method: 'GET', url: `${baseUrl.replace(/\/+$/, '')}/api`, note: 'API root probe' },
      { kind: 'http', method: 'GET', url: `${baseUrl.replace(/\/+$/, '')}/api/v1`, note: 'Versioned API probe' },
    ];
  },

  investigatorDirective() {
    return null;
  },

  requiredProofArtifacts() {
    return null;
  },
};
