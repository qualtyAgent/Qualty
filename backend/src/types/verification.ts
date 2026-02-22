/** All possible verdicts for a single claim after browser verification. */
export const CLAIM_STATUSES = ['verified', 'larp', 'untestable', 'site_not_functioning', 'inconclusive'] as const;

/** Possible verdicts for a single claim after browser verification. */
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

/** All possible machine-readable reason codes. */
export const CLAIM_REASON_CODES = [
  'REAL_OUTPUT_OBSERVED',
  'NEGATIVE_PROOF',
  'MISSING_PRECONDITION',
  'AUTH_REQUIRED',
  'ACCESS_BLOCKED',
  'RATE_LIMITED',
  'TIME_BUDGET_EXHAUSTED',
  'INSUFFICIENT_EVIDENCE',
  'SYSTEM_ERROR',
] as const;

/** Machine-readable reason code explaining why a claim received its status. */
export type ClaimReasonCode = (typeof CLAIM_REASON_CODES)[number];

/** Per-claim verdict from the browser verification agent. */
export interface ClaimVerdict {
  /** The claim text that was verified. */
  claim: string;
  /** Verdict: verified, larp, untestable, etc. */
  status: ClaimStatus;
  /** Concise evidence summary supporting the verdict. */
  evidence?: string;
  /** Machine-readable reason code for metrics/analysis. */
  reasonCode?: ClaimReasonCode;
  /** Confidence score from 0 to 1. */
  confidence?: number;
  /** Explicit missing prerequisites that prevented verification. */
  preconditionsMissing?: string[];
}

/**
 * Aggregate stats from a browser verification run, cached alongside the token.
 * Contains the run-level summary — step count, timing, cost — but not the per-claim verdicts.
 */
export interface VerificationMetadata {
  /** Total investigator steps taken across all claims. */
  stepsUsed: number;
  /** Wall-clock time for the entire verification run in milliseconds. */
  totalTimeMs: number;
  /** Total LLM API cost in dollars. */
  apiCost?: number;
  /** Number of LLM roundtrips. */
  llmCalls?: number;
  /** Stable ID for this verification run (logs, metrics, replay). */
  runId: string;
}

/**
 * Full verification result — run-level metadata + per-claim verdicts.
 * This is the shape returned by the browser agent after verifying all claims.
 */
export interface VerificationResult {
  /** Per-claim verdicts from the browser agent. */
  verdicts: ClaimVerdict[];
  /** Aggregate run stats (step count, timing, cost, run ID). */
  metadata: VerificationMetadata;
  /** Top-level error message if the entire run failed. */
  error?: string;
}
