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
// Tested against claim text only (not pass condition) for per-claim matching.
// Pass conditions contain incidental keywords ("API access", "response") that
// describe verification methodology, not the feature itself.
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
   * Per-claim match: checks claim text for API/auth keywords.
   * A site can have 3 claims and only the one about "REST API" or "bearer token"
   * will activate this adapter.
   */
  matchesClaim(claim) {
    return AUTH_API_HINT.test(claim.claim);
  },

  /**
   * Advisory hints injected into the preflight context block.
   * These are suggestions the investigator may follow — the hard enforcement
   * comes from investigatorDirective() below.
   */
  claimHints(claim) {
    if (!AUTH_API_HINT.test(claim.claim)) return [];
    return [
      'This is an API/auth claim. Look for a docs or API documentation page on the site first.',
      'If docs exist, use the documented endpoints. If not, try common paths like /api, /api/v1, /graphql.',
      'Use http_request to probe discovered endpoints directly.',
      'Compare responses with and without auth headers to separate "needs auth" from "does not exist."',
      'A 200 status code alone is NOT proof — verify the response body contains real, structured data.',
      'WARNING: A 404 from a guessed URL is NOT evidence the feature is missing — find the real URL first.',
    ];
  },

  /**
   * Hard directive injected into the investigator's system prompt.
   * Unlike claimHints (advisory), this is a mandatory protocol block labeled
   * "ADAPTER DIRECTIVE" that the investigator treats as a hard rule.
   *
   * Uses launchpad-style mandatory language ("MUST", "not optional", "Do NOT")
   * to override the base prompt's speed-first bias. The base prompt tells the
   * LLM to "reach execution_attempted quickly" which causes it to guess
   * endpoints like /api/database — producing false 404s that trigger early exit.
   * This directive forces docs-first discovery so the real endpoints are found.
   */
  investigatorDirective(claim) {
    if (!AUTH_API_HINT.test(claim.claim)) return null;
    return `\
API / DATA-ENDPOINT VERIFICATION PROTOCOL (mandatory — overrides general priorities):

You MUST check documentation or navigation links BEFORE probing endpoints. This is not optional.

Why: Guessing endpoint URLs (like /api/database, /api/endpoints) produces false 404 evidence that triggers premature \
investigation termination. For endpoint and API claims, docs-first IS the fastest correct path.

Step sequence:
1. Check the preflight report for nav/footer links labeled Docs, Documentation, API, Directory, or similar. \
Also look for aria refs pointing to doc pages (e.g. @e0 "Docs").
2. If a docs/documentation page exists, navigate to it FIRST and extract the real endpoint paths, HTTP methods, and \
any auth requirements.
3. If no docs page exists, look for navigation links that relate to the claimed feature (e.g. a "Database" or \
"Directory" nav link) and follow them.
4. Only AFTER steps 1-3 are exhausted, fall back to common paths: /api, /api/v1, /api/v2, /graphql.
5. Use http_request to make actual requests to discovered (not guessed) endpoints.
6. If the claim involves authentication, test with and without auth headers — a 401/403 vs 200 proves the auth \
system exists.
7. Verify response bodies contain real structured data (JSON with meaningful fields, data tables, dynamic records) — \
not just a status page or HTML shell.

Do NOT call http_request with guessed URLs (like /api/database, /api/endpoints) before completing steps 1-3.
A 404 from a GUESSED URL is NOT evidence the feature is missing — it only means you guessed wrong.
Do NOT report the API as working based on just an HTTP 200 status. An empty 200 or a generic welcome page is NOT a \
working API.`;
  },

  /**
   * Judge-level safety net: requires actual data proof before "verified."
   * Even if the investigator misbehaves (guesses URLs, gets 404s), the Judge
   * cannot return "verified" without structured content evidence. Broad enough
   * for REST JSON, GraphQL, data tables — specific enough to reject empty 200s
   * and false 404 evidence.
   */
  requiredProofArtifacts(claim) {
    if (!AUTH_API_HINT.test(claim.claim)) return null;
    return [
      'API endpoint or data page returning real structured content (JSON response, data table, or dynamic records) ' +
        'relevant to the claimed feature',
    ];
  },
};
