// ============================================
// tools/requestGuidance.ts — Escalate to Opus Advisor
// ============================================

import { VerifyLogger } from "../logger";

// Execute the "request_guidance" tool — escalate to Opus when stuck.
// Returns guidanceRequested=true so the orchestrator knows to call Opus.
export function executeRequestGuidance(
  toolInput: Record<string, unknown>,
  vlog: VerifyLogger,
): { text: string; guidanceRequested: boolean } {
  const tried = toolInput.tried as string;
  const stuckReason = toolInput.stuck_reason as string;

  vlog.log(`  [request_guidance] Tried: ${tried}`);
  vlog.log(`  [request_guidance] Stuck: ${stuckReason}`);

  return {
    text: `Guidance requested. An expert advisor will review your investigation and suggest next steps.`,
    guidanceRequested: true,
  };
}
