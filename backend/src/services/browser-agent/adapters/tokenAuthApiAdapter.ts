// ============================================
// tokenAuthApiAdapter.ts — API / auth-gated endpoint adapter
// ============================================
// Matches claims about APIs, authentication systems, OAuth, bearer tokens,
// and protected endpoints — common in DeFi platforms, token analytics APIs,
// and crypto project backends.
// Forces the Investigator to look for API docs first before guessing endpoints,
// and to verify responses contain real structured data (not just status codes).

import { ClaimAdapter } from './types';

// Keywords that indicate an API or authentication feature.
// Tested against claim.claim + claim.passCondition for per-claim matching.
// Includes data-layer terms (endpoint, database, provider) that signal
// backend infrastructure even when "API" isn't explicitly mentioned.
const AUTH_API_HINT = /\b(api|oauth|auth|bearer|key|endpoint|endpoints|database|provider|providers)\b/i;

export const tokenAuthApiAdapter: ClaimAdapter = {
  id: 'token-auth-api',
  // Lowest confidence among current adapters (launchpad=0.85, realtime=0.75).
  // "API" and "auth" keywords can appear in non-API contexts (e.g. "auth wallet"),
  // so we keep confidence lower to avoid overriding more specific adapters.
  confidence: 0.7,

  /**
   * Per-claim match: checks claim text + pass condition for API/auth keywords.
   * A site can have 3 claims and only the one about "REST API" or "bearer token"
   * will activate this adapter.
   */
  matchesClaim(claim) {
    return AUTH_API_HINT.test(`${claim.claim} ${claim.passCondition}`);
  },

  /**
   * Advisory hints injected into the preflight context block.
   * These are suggestions the investigator may follow — the hard enforcement
   * comes from investigatorDirective() below.
   */
  claimHints(claim) {
    if (!AUTH_API_HINT.test(`${claim.claim} ${claim.passCondition}`)) return [];
    return [
      'This is an API/auth claim. Look for a docs or API documentation page on the site first.',
      'If docs exist, use the documented endpoints. If not, try common paths like /api, /api/v1, /graphql.',
      'Use http_request to probe discovered endpoints directly.',
      'Compare responses with and without auth headers to separate "needs auth" from "does not exist."',
      'A 200 status code alone is NOT proof — verify the response body contains real, structured data.',
    ];
  },

  /**
   * Hard directive injected into the investigator's system prompt.
   * Unlike claimHints (advisory), this is a mandatory protocol block labeled
   * "ADAPTER DIRECTIVE" that the investigator treats as a hard rule.
   */
  investigatorDirective(claim) {
    if (!AUTH_API_HINT.test(`${claim.claim} ${claim.passCondition}`)) return null;
    return `\
API VERIFICATION PROTOCOL:
You MUST find and probe real API endpoints. Do NOT blindly guess URLs.
1. First, look for API documentation: check for /docs, /api-docs, /swagger, /redoc, or a "Docs" / "API" link in the \
navigation
2. If docs are found, use the documented endpoints and parameters
3. If no docs exist, THEN try common paths: /api, /api/v1, /api/v2, /graphql, or endpoints visible in network traffic
4. Use http_request to make actual requests to discovered endpoints
5. If the claim involves authentication, test with and without auth headers — a 401/403 with auth vs 200 without \
proves the auth system exists
6. Verify response bodies contain real structured data (JSON with meaningful fields), not just a status page or HTML
7. Report evidence: real_output_observed (strong) ONLY if the endpoint returned real, structured data relevant to the \
claim
Do NOT report the API as working based on just an HTTP 200 status.
An empty 200 or a generic welcome page is NOT a working API.`;
  },

  /**
   * No special proof artifacts required for the Judge.
   * API claims are too varied (REST, GraphQL, WebSocket, RPC) to enforce
   * a single proof pattern. The directive above ensures the Investigator
   * does the right work; the Judge evaluates the evidence holistically.
   */
  requiredProofArtifacts() {
    return null;
  },
};
