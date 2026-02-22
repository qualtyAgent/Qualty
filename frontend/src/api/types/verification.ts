/** All possible verdicts for a single claim after browser verification. */
export type ClaimStatus = "verified" | "larp" | "untestable" | "site_not_functioning" | "inconclusive";

/** All possible machine-readable reason codes. */
export type ClaimReasonCode =
  | "REAL_OUTPUT_OBSERVED"
  | "NEGATIVE_PROOF"
  | "MISSING_PRECONDITION"
  | "AUTH_REQUIRED"
  | "ACCESS_BLOCKED"
  | "RATE_LIMITED"
  | "TIME_BUDGET_EXHAUSTED"
  | "INSUFFICIENT_EVIDENCE"
  | "SYSTEM_ERROR";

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

// ====================================================================
// DrainReport — user-facing drain summary (mirrors backend type)
// ====================================================================
// Shown when the investigation wallet was drained during verification.
// Lamport values are raw integers; the UI converts to SOL (/ 1e9).

/** Drain report — shown when the investigation wallet was drained */
export interface DrainReport {
  /** SOL balance in lamports right after wallet funding */
  startingBalanceLamports: number;
  /** SOL balance in lamports when drain was detected */
  endingBalanceLamports: number;
  /** Unauthorized SOL outflow in lamports */
  amountDrainedLamports: number;
  /** Whether any SPL tokens disappeared from the wallet */
  tokensDrained: boolean;
  /** ISO timestamp of when drain was detected */
  detectedAt: string;
  /** Which tool call preceded the drain detection */
  triggeringTool: string;
}

/** Aggregate stats from a browser verification run (step count, timing, cost). */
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

/** Full verification result — run-level metadata + per-claim verdicts. */
export interface VerificationResult {
  /** Per-claim verdicts from the browser agent. */
  verdicts: ClaimVerdict[];
  /** Aggregate run stats (step count, timing, cost, run ID). */
  metadata: VerificationMetadata;
  /** Top-level error message if the entire run failed. */
  error?: string;

  // Whether a funded ephemeral wallet was available for this verification run.
  // When false or undefined, wallet-gated claims could not be verified.
  walletAvailable?: boolean;

  // Whether the site was confirmed as a drainer.
  // true = the site drained SOL or tokens from the investigation wallet
  // beyond approved transaction costs. This triggers an automatic LARP
  // verdict for all claims — draining is definitive evidence.
  isDrainer?: boolean;

  // Detailed drain report — only present when isDrainer is true.
  // Contains starting balance, ending balance, and amount drained.
  drainReport?: DrainReport;
}
