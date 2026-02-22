import type { ClaimInstruction } from "./claim";

export interface CostBreakdown {
  socialData: number;
  llm: number;
  total: number;
}

export interface TwitterProfile {
  handle: string;
  bio?: string;
  followers?: number;
}

export interface TwitterAnalysis {
  profile: TwitterProfile;
  claims: ClaimInstruction[];
  tweetsUsed?: string[];
  cost?: CostBreakdown;
}
