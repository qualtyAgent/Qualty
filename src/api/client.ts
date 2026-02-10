import { API_BASE } from "../constants/api";

export interface Token {
  address: string;
  chain: string;
  name: string;
  symbol: string;
  image: string;
  website: string;
  websites: { url: string; label: string }[];
  twitter?: string;
  telegram?: string;
  marketCap: number;
  liquidity: number;
  dexUrl: string;
}

export interface Tier1Result {
  passed: boolean;
  domainType?: string;
  reason?: string;
}

export interface TwitterAnalysis {
  handle: string;
  bio: string;
  followers: number;
  claims: string[];
}

export type ClaimStatus = "verified" | "unverified" | "inconclusive";

export interface ClaimVerification {
  claim: string;
  status: ClaimStatus;
  evidence: string;
}

export interface VerificationResult {
  verified: ClaimVerification[];
  stepsUsed: number;
  totalTimeMs: number;
  error?: string;
}

export interface CheckResult {
  token: Token;
  tier1: Tier1Result | null;
  twitter: TwitterAnalysis | null;
  verification: VerificationResult | null;
  error?: string;
}

export const checkToken = async (address: string): Promise<CheckResult> => {
  const res = await fetch(`${API_BASE}/check/${encodeURIComponent(address)}`);
  const data = await res.json();

  if (data.error && !data.token) {
    throw new Error(data.error);
  }

  return data as CheckResult;
};
