export type DomainType = "custom" | "developer" | "social" | "aggregator" | "free-builder" | "unknown";
export interface Tier1Result {
    passed: boolean;
    reason?: string;
    domainType: DomainType;
}
export declare function runTier1(websiteUrl: string): Tier1Result;
