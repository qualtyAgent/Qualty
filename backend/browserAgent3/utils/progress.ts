// ============================================
// utils/progress.ts — Progress detection for the Investigator
// ============================================
// Defines which tools are non-visual (skip screenshot after them)
// and a helper to check if the Investigator made progress this step.

// Tools that don't change the visible page — skip screenshot after these.
// Used by the Investigator loop to optimize API calls (fewer screenshots = smaller payloads).
export const NON_VISUAL_TOOLS = new Set(["report_evidence", "request_guidance", "http_request", "run_javascript"]);

// Check if progress was made this step by comparing current vs previous state.
// Progress = new URL visited OR new evidence reported.
export function checkProgress(
  currentUrl: string,
  lastUrl: string,
  currentEvidenceCount: number,
  lastEvidenceCount: number,
): boolean {
  return currentUrl !== lastUrl || currentEvidenceCount > lastEvidenceCount;
}
