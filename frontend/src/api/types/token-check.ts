import type { Tier1Result, Token } from "./token";
import type { TwitterAnalysis } from "./twitter";

export interface CheckResult {
  token?: Token;
  tier1: Tier1Result | null;
  twitter: TwitterAnalysis | null;
  error?: string;
}
