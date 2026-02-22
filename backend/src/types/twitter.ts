import { ExtractedClaim } from './claim';
import { CostBreakdown } from './cost';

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
export interface TwitterAnalysisResult {
  /** Cached X/Twitter profile data. */
  profile: TwitterProfile;
  /** Sonnet-extracted claims with verification instructions. */
  claims: ExtractedClaim[];
  /** All tweet texts sent to the LLM for claim extraction (audit/debug). */
  tweetsUsed?: string[];
  /** Per-check cost breakdown (only present when APIs were called). */
  cost?: CostBreakdown;
}
