import type { ExtractedClaim } from "./claim";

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
  claims: ExtractedClaim[];
  tweetsUsed?: string[];
  cost?: CostBreakdown;
}
