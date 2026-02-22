export type ClaimStatus = "verified" | "larp" | "untestable" | "site_not_functioning" | "inconclusive";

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

export interface ClaimVerification {
  claim: string;
  status: ClaimStatus;
  evidence: string;
  reasonCode?: ClaimReasonCode;
  confidence?: number;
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

export interface VerificationResult {
  verified: ClaimVerification[];
  stepsUsed: number;
  totalTimeMs: number;
  apiCost?: number;
  llmCalls?: number;
  runId: string;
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
