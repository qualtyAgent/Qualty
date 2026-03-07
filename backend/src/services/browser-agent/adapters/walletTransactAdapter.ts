// ============================================
// walletTransactAdapter.ts — Wallet transaction budget urgency adapter
// ============================================
// Matches claims that require on-chain transactions (mint, swap, stake, etc.)
// and injects a hard directive telling the investigator to call declare_budget_limited
// IMMEDIATELY when it discovers a fee exceeding its wallet balance.
//
// WHY THIS EXISTS: Without this adapter, the investigator sees a fee > balance but
// continues gathering evidence (opening docs, clicking buttons, reporting multiple
// artifacts) for 25-50s before finally calling declare_budget_limited. By then,
// sibling claims have already finished and missed the shared discovery signal.
// This adapter forces immediate declaration so the budget-limited signal propagates
// to other claims in time.

import { ClaimAdapter } from './types';

// Keywords that indicate a claim requires an on-chain transaction.
// Self-contained copy — adapters don't import from the classifier because
// adapters are standalone modules and the classifier regex includes word
// boundaries that we want to match exactly.
const WALLET_TRANSACT_HINT = new RegExp(
  '\\b(' +
    [
      'swap',
      'buy',
      'buying',
      'purchase',
      'purchasing',
      'sell',
      'trade',
      'stake',
      'staking',
      'unstake',
      'transaction',
      'transfer',
      'mint',
      'minting',
      'bridge',
      'airdrop',
      'deposit',
      'withdraw',
      'lending',
      'borrow',
      'launch',
      'launchpad',
    ].join('|') +
    ')\\b',
  'i',
);

export const walletTransactAdapter: ClaimAdapter = {
  id: 'wallet-transact-budget',
  // Higher than realtime (0.75) and tokenAuthApi (0.7), lower than launchpad (0.85).
  // When a claim mentions both "live" (realtime) and "minting" (wallet-transact),
  // the wallet transaction aspect is more important — budget-limited declarations
  // are time-critical and must not be delayed by the realtime feed protocol.
  // Launchpad still wins because it has its own on-chain verification flow.
  confidence: 0.8,

  /**
   * Per-claim match: checks claim text + pass condition for transaction keywords.
   * A site can have 3 claims and only the one about "minting" or "swap" will
   * activate this adapter — unless a higher-confidence adapter (launchpad) wins.
   */
  matchesClaim(claim) {
    return WALLET_TRANSACT_HINT.test(`${claim.claim} ${claim.passCondition}`);
  },

  /**
   * Advisory hints injected into the preflight context block.
   * These are softer suggestions — the hard enforcement comes from
   * investigatorDirective() below.
   */
  claimHints(_claim) {
    return [
      'This claim requires an on-chain transaction. Check fees/costs against your wallet balance early.',
      'If the required fee exceeds your wallet balance, call declare_budget_limited immediately.',
    ];
  },

  /**
   * Hard directive injected into the investigator's system prompt as an
   * `ADAPTER DIRECTIVE:` block. Forces immediate declare_budget_limited when
   * the investigator discovers fee > balance — no extra evidence gathering,
   * no clicking the transaction button, no opening docs tabs.
   */
  investigatorDirective(_claim) {
    return `\
WALLET BUDGET PROTOCOL:
This claim requires an on-chain transaction (mint, swap, stake, etc.). Your wallet has limited SOL.
- If you see a fee, price, or cost in the UI or docs that exceeds your wallet balance, call \
declare_budget_limited IN THE SAME STEP. You may batch it with a single report_evidence call, \
but do NOT continue investigating after that.
- Do NOT open additional tabs, read docs, or navigate away after discovering the fee exceeds your balance.
- Do NOT click the transaction button if you already know the fee exceeds your balance — it will fail.
- Seeing the fee amount in UI text + knowing your wallet balance = sufficient proof. \
No additional evidence collection is needed before declaring budget-limited.

When fee > balance, respond with exactly two tool calls in one step:
1. report_evidence(type="negative", stage="capability_detected", payload="Fee: [amount] SOL, Wallet: [balance] SOL", ...)
2. declare_budget_limited(required_action="...", reason="Fee [amount] SOL exceeds balance [balance] SOL")
Do NOT split these across two steps.`;
  },

  /**
   * No special Judge proof gate needed — budget-limited claims short-circuit
   * to untestable before the Judge, so the Judge never evaluates them.
   */
  requiredProofArtifacts(_claim) {
    return null;
  },
};
