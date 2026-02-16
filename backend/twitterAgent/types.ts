// ============================================
// types.ts — Local type definitions for the Twitter agent
// ============================================
// Interfaces for SocialData API responses, internal data structures,
// and the LogFn callback type used across all twitter agent files.

// Import shared types from the backend root
import { ExtractedClaim } from '../types';

// ============================================
// SocialData API response types
// ============================================

// Shape of a user profile returned by SocialData's /twitter/user/:handle endpoint.
// We only pull the fields we actually use — the real response has many more.
export interface SocialDataUser {
  id: number;
  id_str: string;
  description: string;
  followers_count: number;
  statuses_count: number;
  created_at: string;
}

// Shape of a single tweet from SocialData's search or timeline endpoints.
// full_text is the complete tweet text (sometimes it's in "text" instead).
export interface SocialDataTweet {
  id: number;
  id_str: string;
  full_text?: string;
  text?: string;
  tweet_created_at: string;
  retweeted_status?: object;
  is_quote_status?: boolean;
}

// A page of tweets from SocialData — includes a cursor for pagination.
// When next_cursor is null/undefined, there are no more pages.
export interface SocialDataPage {
  tweets: SocialDataTweet[];
  next_cursor?: string;
}

// ============================================
// Internal data structures
// ============================================

// Raw claim shape from the LLM response before validation.
// Fields are optional because the LLM might return malformed objects.
export interface RawClaim {
  claim?: string;
  mentions?: number;
  verify?: string;
  details?: unknown[];
}

// Result of fetching tweets — just the tweets array.
// Could be extended later with metadata (e.g., fetch method used).
export interface FetchResult {
  tweets: SocialDataTweet[];
}

// Result of running the LLM claim extraction.
// Includes the validated claims plus token usage for cost tracking.
export interface ModelResult {
  claims: ExtractedClaim[];
  inputTokens: number;
  outputTokens: number;
}

// ============================================
// Logging callback type
// ============================================

// Optional log callback — when provided, analyzeTwitter sends progress
// updates that the server can stream to the frontend via SSE.
export type LogFn = (message: string) => void;

// No-op logger used when no callback is provided (keeps code clean).
export const noop: LogFn = () => {};
