// ============================================
// tools/declareCredentialBlocked.ts — Declare a claim untestable (third-party credentials)
// ============================================
// When the investigator discovers that a claimed feature requires a third-party API key
// or credential (e.g., Helius API key, Alchemy key, OpenAI key) that the browser agent
// cannot provide, this tool provides an explicit escape hatch.
//
// Guard: requires at least 1 evidence artifact OR totalSteps >= 2 before allowing
// the call. This prevents premature exits on claims that might be testable without
// credentials — the investigator must first attempt some web-based verification.

import { VLog } from '../logger';
import { EvidenceArtifact } from '../types';
import { ToolResult } from './executeTool';

/** Minimum number of evidence artifacts before declare_credential_blocked is allowed. */
const MIN_EVIDENCE_BEFORE_DECLARE = 1;

/**
 * Execute the declare_credential_blocked tool — marks a claim as untestable because it
 * requires a third-party API key or credential that the browser agent cannot provide.
 *
 * @param toolInput — LLM-provided tool input with `provider` and `credential_type` fields
 * @param evidence — current evidence array (used for the premature-exit guard)
 * @param vlog — structured logger for investigation logs
 * @param totalSteps — total investigation steps taken so far (httpRequestAttempts + uiExecutionAttempts)
 * @returns ToolResult with stopRequested=true to immediately end investigation
 */
export const executeDeclareCredentialBlocked = (
  toolInput: Record<string, unknown>,
  evidence: EvidenceArtifact[],
  vlog: VLog,
  totalSteps: number,
): ToolResult => {
  const provider = (toolInput.provider as string) || 'unknown provider';
  const credentialType = (toolInput.credential_type as string) || 'API key';

  // --- Premature exit guard ---
  // Prevent the LLM from calling this tool on step 1 to skip difficult claims.
  // Some claims might be partially testable without credentials — e.g. a site that
  // shows a demo mode or public dashboard alongside the credentialed feature.
  // Allow if the agent has already done enough work: either gathered evidence OR
  // taken 2+ investigation steps (HTTP requests / UI executions).
  if (evidence.length < MIN_EVIDENCE_BEFORE_DECLARE && totalSteps < 2) {
    vlog.log(
      `  [declare_credential_blocked] BLOCKED — need at least ${MIN_EVIDENCE_BEFORE_DECLARE} evidence artifact(s) ` +
        `before declaring credential-blocked (current: ${evidence.length}). Investigate further first.`,
    );
    return {
      text:
        `Cannot declare credential-blocked yet — investigate further before giving up. ` +
        `Check for demo modes, public features, or other testable parts first. ` +
        `You need at least ${MIN_EVIDENCE_BEFORE_DECLARE} evidence artifact(s) before calling this tool.`,
      guidanceRequested: false,
    };
  }

  // --- Emit weak negative evidence about the credential requirement ---
  // This evidence is stored with the claim so the user sees WHY it was untestable.
  // Weak/negative because it's not proof the feature is fake — it's proof we can't access it.
  evidence.push({
    type: 'negative',
    stage: 'execution_attempted',
    claim_fragment: `credential blocked: ${provider}`,
    location: provider,
    payload:
      `Feature requires a ${provider} ${credentialType} that Qualty cannot provide. ` +
      `Third-party credentials cannot be guessed or substituted with safe defaults.`,
    strength: 'weak',
  });

  vlog.log(
    `  [declare_credential_blocked] Claim declared untestable: provider="${provider}", type="${credentialType}"`,
  );

  return {
    text:
      `Claim declared untestable. Provider: ${provider}, credential: ${credentialType}. ` +
      `The Judge will receive your reasoning and mark this claim as untestable (THIRD_PARTY_CREDENTIALS).`,
    guidanceRequested: false,
    stopRequested: true, // Immediately end investigation for this claim
  };
};
