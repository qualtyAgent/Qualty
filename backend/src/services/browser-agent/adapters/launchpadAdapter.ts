// ============================================
// launchpadAdapter.ts — Launchpad / token-creator site adapter
// ============================================
// Matches claims about token launch/deploy/create flows (pump.fun-style launchpads)
// based on claim text and pass condition — not site-level nav links.
// Provides a hard investigator directive that forces a real launch attempt and
// a Judge proof gate that requires on-chain transaction confirmation before "verified".

import { ClaimAdapter } from './types';

// Keywords that indicate a launch/deploy/create-token flow.
// Tested against claim.claim + claim.passCondition for per-claim matching.
const LAUNCH_HINT = /\b(launch|deploy\s+token|create\s*token|mint\s*token|token\s*launch|launchpad)/i;

export const launchpadAdapter: ClaimAdapter = {
  id: 'launchpad',
  // Highest confidence among current adapters (git=0.8, realtime=0.75, tokenAuth=0.7).
  // Launchpad detection is high-signal — if the claim mentions "launch" or "pump",
  // it's almost certainly about token launching.
  confidence: 0.85,

  /**
   * Per-claim match: checks claim text + pass condition for launch keywords.
   * This is the primary gate — a site can have 3 claims and only the one about
   * "token launchpad" will activate this adapter.
   */
  matchesClaim(claim) {
    return LAUNCH_HINT.test(`${claim.claim} ${claim.passCondition}`);
  },

  /**
   * Advisory hints injected into the preflight context block.
   * These are suggestions the investigator may follow — the hard enforcement
   * comes from investigatorDirective() below.
   */
  claimHints(claim) {
    if (!LAUNCH_HINT.test(`${claim.claim} ${claim.passCondition}`)) return [];
    return [
      'This is a token launch claim. Navigate to the launch/deploy flow.',
      'Fill token details with safe test values (name, symbol, image).',
      'Execute the launch and capture the resulting transaction signature.',
      'After launch, use verify_transaction to confirm the tx landed on-chain.',
    ];
  },

  /**
   * Deterministic probe URLs for the evidence gate fallback.
   * Low value for launchpads (a 200 on /launch just means the page loads,
   * not that launching works), but kept for consistency with other adapters.
   */
  deterministicProbes(baseUrl) {
    return [
      {
        kind: 'http' as const,
        method: 'GET' as const,
        url: `${baseUrl.replace(/\/+$/, '')}/launch`,
        note: 'Launch page',
      },
      {
        kind: 'http' as const,
        method: 'GET' as const,
        url: `${baseUrl.replace(/\/+$/, '')}/create`,
        note: 'Create token page',
      },
    ];
  },

  /**
   * Hard directive injected into the investigator's system prompt.
   * Unlike claimHints (advisory), this is a mandatory protocol block labeled
   * "ADAPTER DIRECTIVE" that the investigator treats as a hard rule.
   */
  investigatorDirective(claim) {
    if (!LAUNCH_HINT.test(`${claim.claim} ${claim.passCondition}`)) return null;
    return `\
LAUNCHPAD VERIFICATION PROTOCOL:
You MUST attempt to launch a token. This is not optional.
1. Navigate to the launch/deploy/create token page
2. Fill required fields with safe test values (token name: "TestToken", symbol: "TEST", supply: use default or minimum)
3. Connect wallet if required (use connect_wallet tool)
4. Click the launch/deploy/create button
5. If a transaction is triggered, capture the signature
6. Call verify_transaction with the signature to confirm it landed on-chain
7. Report evidence: execution_succeeded (strong) only if verify_transaction returns VERIFIED
Do NOT report execution_succeeded from just a toast or UI confirmation.
A button click alone is NOT sufficient proof — on-chain confirmation is required.`;
  },

  /**
   * Proof artifacts the Judge must see before returning "verified".
   * Appended to the Judge's activation summary as a deterministic warning.
   * Without on-chain tx confirmation, the Judge cannot call the claim verified.
   */
  requiredProofArtifacts(claim) {
    if (!LAUNCH_HINT.test(`${claim.claim} ${claim.passCondition}`)) return null;
    return ['On-chain transaction confirmation via verify_transaction (VERIFIED status)'];
  },
};
