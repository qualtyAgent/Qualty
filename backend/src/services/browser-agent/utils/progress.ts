// ============================================
// utils/progress.ts — Progress detection for the Investigator
// ============================================
// Defines which tools are non-visual (skip screenshot after them)
// and a helper to check if the Investigator made progress this step.

// Tools that don't change the visible page — skip screenshot after these.
// Used by the Investigator loop to optimize API calls (fewer screenshots = smaller payloads).
export const NON_VISUAL_TOOLS = new Set([
  'report_evidence',
  'stop_investigation',
  'http_request',
  'run_javascript',
  'fetch_token_address',
  'wait', // Pause to let async content render — no visual change until next snapshot
  'declare_external_platform', // Claim lives on external platform — immediately ends investigation
  'declare_credential_blocked', // Claim needs third-party credentials — immediately ends investigation
  'declare_budget_limited', // Wallet budget insufficient — immediately ends investigation
  'declare_captcha_blocked', // CAPTCHA blocks auth flow — immediately ends investigation
]);

// Error prefixes that indicate a tool call FAILED (not real progress).
// Used to distinguish successful non-visual tool execution from errors.
const ERROR_PREFIXES = ['Error:', 'Blocked:', 'JavaScript error:', 'Unknown tool:', 'Could not find', 'Tool crash'];

// Check if a tool result text represents a successful execution (not an error).
// Used to count non-visual tool successes as progress so the agent isn't killed
// for running run_javascript or http_request to investigate (e.g., probing APIs,
// searching JS bundles, checking localStorage).
export function isSuccessfulToolResult(resultText: string): boolean {
  return !ERROR_PREFIXES.some((prefix) => resultText.startsWith(prefix));
}

// Check if progress was made this step by comparing current vs previous state.
// Progress = new URL visited OR new evidence reported OR DOM snapshot changed.
// The snapshotChanged flag catches SPA interactions (tab switches, button clicks
// that change page content) where the URL stays the same and no evidence was
// reported yet. Without this, the agent gets killed for "no progress" while
// actively interacting with SPAs (e.g., adding agents to a chat UI).
// Non-visual tool success alone is intentionally excluded: repeated JS/API probes
// can otherwise create infinite "progress" loops with no new evidence.
export function checkProgress(
  currentUrl: string,
  lastUrl: string,
  currentEvidenceCount: number,
  lastEvidenceCount: number,
  snapshotChanged?: boolean,
): boolean {
  return currentUrl !== lastUrl || currentEvidenceCount > lastEvidenceCount || !!snapshotChanged;
}
