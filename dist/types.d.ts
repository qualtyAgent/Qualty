export interface Token {
    address: string;
    chain: string;
    name: string;
    symbol: string;
    image: string;
    website: string;
    websites: {
        url: string;
        label: string;
    }[];
    twitter?: string;
    telegram?: string;
    marketCap: number;
    liquidity: number;
    dexUrl: string;
}
export interface CostBreakdown {
    socialData: number;
    sonnet: number;
    total: number;
}
export interface ExtractedClaim {
    claim: string;
    mentions: number;
    verify: string;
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
export interface VerifyClaim {
    claim: string;
    verify: string;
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
    apiCost?: number;
    llmCalls?: number;
    error?: string;
}
