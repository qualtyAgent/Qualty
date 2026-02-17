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

export interface VerificationResult {
  verified: ClaimVerification[];
  stepsUsed: number;
  totalTimeMs: number;
  apiCost?: number;
  llmCalls?: number;
  runId: string;
  error?: string;
}
