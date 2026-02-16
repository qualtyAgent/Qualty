export type ClaimStatus = "verified" | "larp" | "inconclusive";

export interface ClaimVerification {
  claim: string;
  status: ClaimStatus;
  evidence: string;
}

export interface VerificationResult {
  verified: ClaimVerification[];
  stepsUsed: number;
  totalTimeMs: number;
  apiCost?: number;
  llmCalls?: number;
  error?: string;
}
