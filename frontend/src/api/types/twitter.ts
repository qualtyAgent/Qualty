import type { ClaimInstruction } from "./claim";

export interface CostBreakdown {
  socialData: number;
  llm: number;
  total: number;
}

export interface TwitterAnalysis {
  handle: string;
  bio: string;
  followers: number;
  claims: ClaimInstruction[];
  tweetsUsed?: string[];
  cost?: CostBreakdown;
}
