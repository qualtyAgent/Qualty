import type { ClaimInstruction } from "./claim";

export interface CostBreakdown {
  socialData: number;
  llm: number;
  total: number;
}

// ExtractedClaim is now identical to ClaimInstruction (claim + pass_condition).
// We keep the alias so frontend components can import from the twitter types barrel.
export type ExtractedClaim = ClaimInstruction;

export interface TwitterAnalysis {
  handle: string;
  bio: string;
  followers: number;
  claims: ExtractedClaim[];
  tweetsUsed?: string[];
  cost?: CostBreakdown;
}
