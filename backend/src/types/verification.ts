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
  'WALLET_UNAVAILABLE', // Wallet funding failed — claim requires on-chain verification that is currently unavailable
  'SYSTEM_ERROR',
] as const;

/** Machine-readable reason code explaining why a claim received its status. */
export type ClaimReasonCode = (typeof CLAIM_REASON_CODES)[number];

// ====================================================================
// DrainReport — user-facing drain summary (public API surface)
// ====================================================================
// Minimal drain evidence shown to users when the investigation wallet
// was drained. This is a separate definition from the internal
// DrainReport in wallet-types.ts — same shape, different layer.
// The internal one is for drain detection logic; this one flows to
// the frontend via the VerificationResult API response.

/** User-facing drain report — minimal per locked decision.
 * Only contains starting balance, ending balance, and amount drained.
 * No approved-spend breakdown exposed to users. */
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

  // Whether a funded ephemeral wallet was available for this verification run.
  // When false or undefined, wallet-gated claims could not be verified.
  // The frontend can display "Wallet verification unavailable" to inform the user
  // that certain claims (e.g., "connect wallet to see portfolio") were not testable
  // because the wallet infrastructure was not configured or funding failed.
  walletAvailable?: boolean;

  // Whether the site drained the investigation wallet (Phase 8 drain detection).
  // true = confirmed drainer — unauthorized balance decrease detected.
  // When true, all claims are automatically set to "larp" with drainer evidence.
  // The frontend can display a prominent "DRAINER" warning.
  isDrainer?: boolean;

  // Detailed drain report — only present when isDrainer is true.
  // Contains starting balance, ending balance, and amount drained.
  // Uses the public DrainReport interface defined above (not the internal wallet type).
  drainReport?: DrainReport;
}
