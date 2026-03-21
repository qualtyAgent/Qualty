// ============================================
// tools/declareCaptchaBlocked.ts — Declare a claim untestable (CAPTCHA blocks auth)
// ============================================
// When the investigator discovers that a feature is behind authentication and the
// only auth path (login/register) is blocked by an unpassable CAPTCHA (e.g. Cloudflare
// Turnstile), this tool provides an explicit escape hatch.
//
// Guard: requires at least 1 evidence artifact OR totalSteps >= 2 before allowing
// the call. This prevents premature exits — the investigator must first confirm
// that the CAPTCHA is actually blocking access.

import { VLog } from '../logger';
import { EvidenceArtifact } from '../types';
import { ToolResult } from './executeTool';

/** Minimum number of evidence artifacts before declare_captcha_blocked is allowed. */
const MIN_EVIDENCE_BEFORE_DECLARE = 1;

/**
 * Execute the declare_captcha_blocked tool — marks a claim as untestable because
 * the feature is behind authentication gated by an unpassable CAPTCHA.
 *
 * @param toolInput — LLM-provided tool input with `captcha_type` and `reason` fields
 * @param evidence — current evidence array (used for the premature-exit guard)
 * @param vlog — structured logger for investigation logs
 * @param totalSteps — total investigation steps taken so far (httpRequestAttempts + uiExecutionAttempts)
 * @returns ToolResult with stopRequested=true to immediately end investigation
 */
export const executeDeclareCaptchaBlocked = (
  toolInput: Record<string, unknown>,
  evidence: EvidenceArtifact[],
  vlog: VLog,
  totalSteps: number,
): ToolResult => {
  const captchaType = (toolInput.captcha_type as string) || 'CAPTCHA';
  const reason = (toolInput.reason as string) || 'No reason provided.';

  // --- Premature exit guard ---
  if (evidence.length < MIN_EVIDENCE_BEFORE_DECLARE && totalSteps < 2) {
    vlog.log(
      `  [declare_captcha_blocked] BLOCKED — need at least ${MIN_EVIDENCE_BEFORE_DECLARE} evidence artifact(s) ` +
        `before declaring captcha-blocked (current: ${evidence.length}). Investigate further first.`,
    );
    return {
      text:
        `Cannot declare captcha-blocked yet — investigate further before giving up. ` +
        `Confirm the CAPTCHA is actually blocking the only auth path. ` +
        `You need at least ${MIN_EVIDENCE_BEFORE_DECLARE} evidence artifact(s) before calling this tool.`,
    };
  }

  // --- Emit weak negative evidence about the CAPTCHA block ---
  evidence.push({
    type: 'negative',
    stage: 'execution_attempted',
    claim_fragment: `captcha blocked: ${captchaType}`,
    location: captchaType,
    payload:
      `Feature is behind authentication gated by ${captchaType}, which Qualty cannot bypass. ` +
      `This does not mean the feature is fake — only that automated verification is blocked. ${reason}`,
    strength: 'weak',
  });

  vlog.log(`  [declare_captcha_blocked] Claim declared untestable: captcha="${captchaType}"`);
  vlog.log(`  [declare_captcha_blocked] Reason: ${reason}`);

  return {
    text:
      `Claim declared untestable. CAPTCHA: ${captchaType}. ` +
      `The claim will be marked as untestable (CAPTCHA_BLOCKED).`,
    stopRequested: true,
  };
};
