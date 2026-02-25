/**
 * Pipeline phase — tracks where we are in the verification lifecycle.
 *
 * - `idle` → nothing running, initial state
 * - `extracting` → SSE stream in progress (stages 1+2)
 * - `queued` → stage 3 enqueued, waiting/active in BullMQ
 * - `completed` → all stages finished, full results available
 */
export type VerificationPhase = "idle" | "extracting" | "queued" | "completed";
