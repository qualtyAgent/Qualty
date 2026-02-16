// Input to the browser verification agent — pairs a short claim label
// with a navigation hint so the agent knows WHAT to look for and WHERE.
export interface VerifyClaim {
  claim: string; // Short label, e.g. "Token swap aggregator"
  verify: string; // Navigation hint, e.g. "Click Swap in nav, check for token input fields"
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
