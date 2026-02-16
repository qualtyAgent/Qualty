import type { ClaimInstruction } from "./claim";

export interface CostBreakdown {
  socialData: number;
  llm: number;
  total: number;
}

export interface ExtractedClaim extends ClaimInstruction {
  mentions: number;
  details?: string[];
}

export interface TwitterAnalysis {
  handle: string;
  bio: string;
  followers: number;
  claims: ExtractedClaim[];
  tweetsUsed?: string[];
  cost?: CostBreakdown;
}
