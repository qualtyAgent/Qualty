// ============================================
// tools/declareUntestable.ts — Declare a claim untestable (external platform)
// ============================================
// When the investigator discovers that a claimed feature lives on an external
// platform (Minecraft server, Discord bot, Telegram bot, mobile app) that the
// browser agent cannot interact with, this tool provides an explicit escape hatch.
//
// Guard: requires at least 1 evidence artifact OR 2+ investigation steps before
// allowing the call. This prevents premature exits on difficult-but-web-testable
// claims — the investigator must first attempt some web-based verification.

import { VLog } from '../logger';
import { EvidenceArtifact } from '../types';
import { ToolResult } from './executeTool';

/** Minimum number of evidence artifacts before declare_untestable is allowed. */
const MIN_EVIDENCE_BEFORE_DECLARE = 1;

/**
 * Execute the declare_untestable tool — marks a claim as untestable because it
 * requires interaction with an external platform that the browser agent cannot access.
 *
 * @param toolInput — LLM-provided tool input with `platform` and `reason` fields
 * @param evidence — current evidence array (used for the premature-exit guard)
 * @param vlog — structured logger for investigation logs
 * @returns ToolResult with stopRequested=true to immediately end investigation
 */
export const executeDeclareUntestable = (
  toolInput: Record<string, unknown>,
  evidence: EvidenceArtifact[],
  vlog: VLog,
): ToolResult => {
  const platform = (toolInput.platform as string) || 'unknown platform';
  const reason = (toolInput.reason as string) || 'No reason provided.';

  // --- Premature exit guard ---
  // Prevent the LLM from calling this tool on step 1 to skip difficult claims.
  // Some claims are partially web-testable — e.g. "Discord bot that posts portfolio
  // updates" has a web-visible portfolio the investigator should test first.
  if (evidence.length < MIN_EVIDENCE_BEFORE_DECLARE) {
    vlog.log(
      `  [declare_untestable] BLOCKED — need at least ${MIN_EVIDENCE_BEFORE_DECLARE} evidence artifact(s) ` +
        `before declaring untestable (current: ${evidence.length}). Investigate further first.`,
    );
    return {
      text:
        `Cannot declare untestable yet — investigate further before giving up. ` +
        `Check for indirect web evidence first (third-party APIs, public dashboards, status pages). ` +
        `You need at least ${MIN_EVIDENCE_BEFORE_DECLARE} evidence artifact(s) before calling this tool.`,
      guidanceRequested: false,
    };
  }

  // --- Emit weak negative evidence about the external platform ---
  // This evidence is stored with the claim so the user sees WHY it was untestable.
  // Weak/negative because it's not proof the feature is fake — it's proof we can't reach it.
  evidence.push({
    type: 'negative',
    stage: 'execution_attempted',
    claim_fragment: `external platform: ${platform}`,
    location: platform,
    payload:
      `Claim declared untestable — feature requires interaction with external platform "${platform}". ` +
      `Reason: ${reason}`,
    strength: 'weak',
  });

  vlog.log(`  [declare_untestable] Claim declared untestable: platform="${platform}"`);
  vlog.log(`  [declare_untestable] Reason: ${reason}`);

  return {
    text:
      `Claim declared untestable. Platform: ${platform}. ` +
      `The Judge will receive your reasoning and mark this claim as untestable (EXTERNAL_PLATFORM).`,
    guidanceRequested: false,
    stopRequested: true, // Immediately end investigation for this claim
  };
};
