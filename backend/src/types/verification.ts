// Input to the browser verification agent — pairs a short claim label
// with a pass condition so the agent knows WHAT to prove.
export interface VerifyClaim {
  claim: string; // Short label, e.g. "Token swap aggregator"
  pass_condition: string; // Observable outcome that proves the claim, e.g. "Swap returns a price quote after entering
  // amounts"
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
  | 'SYSTEM_ERROR';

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
}
