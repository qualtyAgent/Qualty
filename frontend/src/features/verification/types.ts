/**
 * Pipeline phase — tracks where we are in the verification lifecycle.
 *
 * - `idle` → nothing running
 * - `verifying` → SSE stream in progress
 * - `done` → stream finished (success or error)
 */
export type VerificationPhase = "idle" | "verifying" | "done";
