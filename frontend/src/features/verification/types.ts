/**
 * Pipeline phase — tracks where we are in the verification lifecycle.
 *
 * - `idle` → nothing running, initial state
 * - `extracting` → SSE stream in progress (stages 1+2, or sprinter crawl)
 * - `queued` → stage 3 enqueued, waiting/active in BullMQ
 * - `completed` → all stages finished, full results available
 */
export type VerificationPhase = "idle" | "extracting" | "queued" | "completed";

/**
 * Scan mode — determines which pipeline runs when the user clicks Verify.
 *
 * - `full` → Full Scan: stages 1+2+3 (token → claims → browser verification)
 * - `sprinter` → Qualty Sprinter: Sprinter only (token → website crawl → CA + social checks)
 */
export type ScanMode = "full" | "sprinter";
