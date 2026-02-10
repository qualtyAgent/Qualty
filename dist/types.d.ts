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
