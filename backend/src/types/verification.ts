// Input to the browser verification agent — pairs a short claim label
// with a pass condition so the agent knows WHAT to prove.
export interface VerifyClaim {
  // Short label, e.g. "Token swap aggregator"
  claim: string;
  // Observable outcome that proves the claim, e.g. "Swap returns a price quote after entering amounts"
  passCondition: string;
}

export type ClaimStatus = 'verified' | 'larp' | 'untestable' | 'site_not_functioning' | 'inconclusive';

export type ClaimReasonCode =
  | 'REAL_OUTPUT_OBSERVED'
  | 'NEGATIVE_PROOF'
  | 'MISSING_PRECONDITION'
  | 'AUTH_REQUIRED'
  | 'ACCESS_BLOCKED'
  | 'RATE_LIMITED'
  | 'TIME_BUDGET_EXHAUSTED'
  | 'INSUFFICIENT_EVIDENCE'
  | 'WALLET_UNAVAILABLE' // Wallet funding failed — claim requires on-chain verification that is currently unavailable
  | 'SYSTEM_ERROR';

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

export interface ClaimVerification {
  claim: string;
  status: ClaimStatus;
  evidence: string;
  reasonCode?: ClaimReasonCode;
  confidence?: number; // 0..1
  preconditionsMissing?: string[]; // Explicit missing prerequisites
}

export interface VerificationResult {
  verified: ClaimVerification[];
  stepsUsed: number;
  totalTimeMs: number;
  apiCost?: number; // Total LLM API cost in dollars
  llmCalls?: number; // Number of LLM roundtrips
  runId: string; // Stable ID for this verification run (logs, metrics, replay)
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
