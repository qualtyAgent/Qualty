// ============================================
// tools/declareBudgetLimited.ts — Declare a claim untestable (wallet budget insufficient)
// ============================================
// When the investigator discovers that verifying a claim requires more SOL
// than the session wallet has available (e.g., a mint fee of 0.1 SOL but only
// 0.046 SOL remaining after acquiring prerequisite tokens), this tool provides
// an explicit escape hatch. Without it, the agent wastes remaining steps
// retrying a transaction it can never afford, then gets killed by no-progress.
//
// Guard: requires at least 1 evidence artifact OR totalSteps >= 2 before allowing
// the call. This prevents premature exits — the investigator must first attempt
// some verification before declaring budget limitation.

import { VLog } from '../logger';
import { EvidenceArtifact } from '../types';
import { ToolResult } from './executeTool';

/** Minimum number of evidence artifacts before declare_budget_limited is allowed. */
const MIN_EVIDENCE_BEFORE_DECLARE = 1;

/**
 * Execute the declare_budget_limited tool — marks a claim as untestable because
 * the session wallet doesn't have enough SOL to complete the required on-chain
 * operation (swap, mint, stake, etc.).
 *
 * @param toolInput — LLM-provided tool input with `required_action` and `reason` fields
 * @param evidence — current evidence array (used for the premature-exit guard)
 * @param vlog — structured logger for investigation logs
 * @param totalSteps — total investigation steps taken so far (httpRequestAttempts + uiExecutionAttempts)
 * @returns ToolResult with stopRequested=true to immediately end investigation
 */
export const executeDeclareBudgetLimited = (
  toolInput: Record<string, unknown>,
  evidence: EvidenceArtifact[],
  vlog: VLog,
  totalSteps: number,
): ToolResult => {
  const requiredAction = (toolInput.required_action as string) || 'on-chain operation';
  const reason = (toolInput.reason as string) || 'Insufficient SOL to complete the required transaction.';

  // --- Premature exit guard ---
  // Prevent the LLM from calling this tool on step 1 to skip difficult claims.
  // The agent must first attempt some verification — connecting wallet, checking
  // balances, or observing the UI — before declaring budget limitation.
  if (evidence.length < MIN_EVIDENCE_BEFORE_DECLARE && totalSteps < 2) {
    vlog.log(
      `  [declare_budget_limited] BLOCKED — need at least ${MIN_EVIDENCE_BEFORE_DECLARE} evidence artifact(s) ` +
        `before declaring budget-limited (current: ${evidence.length}). Investigate further first.`,
    );
    return {
      text:
        `Cannot declare budget-limited yet — investigate further before giving up. ` +
        `Try connecting wallet, checking balances, or observing the UI first. ` +
        `You need at least ${MIN_EVIDENCE_BEFORE_DECLARE} evidence artifact(s) before calling this tool.`,
      guidanceRequested: false,
    };
  }

  // --- Emit weak negative evidence about the budget limitation ---
  // This evidence is stored with the claim so the user sees WHY it was untestable.
  // Weak/negative because it's not proof the feature is fake — it's proof we
  // can't afford to complete the verification. The feature may work perfectly.
  evidence.push({
    type: 'negative',
    stage: 'execution_attempted',
    claim_fragment: `budget limited: ${requiredAction}`,
    location: requiredAction,
    payload:
      `Feature requires "${requiredAction}" but the session wallet has insufficient SOL. ` +
      `${reason} This is a budget limitation, not evidence the feature is broken.`,
    strength: 'weak',
  });

  vlog.log(`  [declare_budget_limited] Claim declared budget-limited: action="${requiredAction}"`);
  vlog.log(`  [declare_budget_limited] Reason: ${reason}`);

  return {
    text:
      `Claim declared untestable due to insufficient wallet budget. Action: ${requiredAction}. ` +
      `The Judge will receive your reasoning and mark this claim as untestable (WALLET_BUDGET_EXCEEDED).`,
    guidanceRequested: false,
    stopRequested: true, // Immediately end investigation for this claim
  };
};
