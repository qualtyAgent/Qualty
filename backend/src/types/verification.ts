// Input to the browser verification agent — pairs a short claim label
// with a pass condition so the agent knows WHAT to prove.
export interface VerifyClaim {
  claim: string; // Short label, e.g. "Token swap aggregator"
  pass_condition: string; // Observable outcome that proves the claim, e.g. "Swap returns a price quote after entering amounts"
}

export type ClaimStatus = 'verified' | 'larp' | 'inconclusive';

export interface ClaimVerification {
  claim: string;
  status: ClaimStatus;
  evidence: string;
}

export interface VerificationResult {
  verified: ClaimVerification[];
  stepsUsed: number;
  totalTimeMs: number;
  apiCost?: number; // Total LLM API cost in dollars
  llmCalls?: number; // Number of LLM roundtrips
  error?: string;
}
