import type { ExtractedClaim } from "./claim";

/**
 * Cost breakdown for a single pipeline run.
 * Tracks how much each external API call cost so we can display it
 * in the frontend and monitor spend over time.
 */
export interface CostBreakdown {
  /** SocialData API cost (profile lookup + tweets fetched). */
  socialData: number;
  /** LLM input + output token cost. */
  llm: number;
  /** Sum of all costs above. */
  total: number;
}

/** Cached X/Twitter profile data from the SocialData API. */
export interface TwitterProfile {
  /** X handle without `@`, e.g. `"exampletoken"`. */
  handle: string;
  /** X bio text at the time of extraction. Absent if the account has no bio. */
  bio?: string;
  /** X follower count at the time of extraction. Absent if unknown. */
  followers?: number;
}

/** Full output from the twitter agent — profile info, extracted claims, and cost tracking. */
export interface TwitterAnalysis {
  /** Cached X/Twitter profile data. */
  profile: TwitterProfile;
  /** Sonnet-extracted claims with verification instructions. */
  claims: ExtractedClaim[];
  /** All tweet texts sent to the LLM for claim extraction (audit/debug). */
  tweetsUsed?: string[];
  /** Per-check cost breakdown (only present when APIs were called). */
  cost?: CostBreakdown;
}
