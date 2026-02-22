/**
 * Local type definitions for the Twitter agent.
 *
 * Interfaces for SocialData API responses, internal data structures,
 * and the LogFn callback type used across all twitter agent files.
 */

import { z } from 'zod';

import { ExtractedClaim } from '../../types/claim';

// ── SocialData API response types ────────────────────────────────────

/**
 * Zod schema for the user profile returned by SocialData's `/twitter/user/:handle` endpoint.
 * Only includes fields we use — the real response has many more.
 * Used in `fetchProfile()` to validate the API response at runtime.
 */
export const SocialDataRawTwitterProfileSchema = z.object({
  id: z.number(),
  id_str: z.string(),
  description: z.string(),
  followers_count: z.number(),
  statuses_count: z.number(),
  created_at: z.string(),
});

/** Inferred type from the Zod schema — replaces the handwritten interface. */
export type SocialDataRawTwitterProfile = z.infer<typeof SocialDataRawTwitterProfileSchema>;

/**
 * Simplified Twitter profile returned by {@link fetchProfile}.
 * Maps the raw SocialData fields to cleaner, camelCase names.
 */
export interface SocialDataTwitterProfile {
  /** Numeric user ID as a string (e.g. `"123456789"`). */
  id: string;
  /** Account bio text. Absent when the account has no bio set. */
  bio?: string;
  /** Number of followers. */
  followers: number;
  /** Total tweet count reported by the profile. */
  totalTweets: number;
  /** Account creation date string (ISO-ish, from SocialData). */
  createdAt: string;
}

/**
 * Single tweet from SocialData's search or timeline endpoints.
 * `full_text` is the complete tweet text (sometimes it's in `text` instead).
 */
export interface SocialDataTweet {
  id: number;
  id_str: string;
  /** Complete tweet text — preferred over `text` when present. */
  full_text?: string;
  /** Shortened tweet text — fallback when `full_text` is absent. */
  text?: string;
  tweet_created_at: string;
  retweeted_status?: object;
  is_quote_status?: boolean;
}

/**
 * A page of tweets from SocialData — includes a cursor for pagination.
 * When `next_cursor` is null/undefined, there are no more pages.
 */
export interface SocialDataPage {
  tweets: SocialDataTweet[];
  /** Pagination cursor for the next page. Absent when no more pages remain. */
  next_cursor?: string;
}

// ── Internal data structures ─────────────────────────────────────────

/**
 * Zod schema for the JSON response returned by Claude's claim extraction.
 *
 * The LLM is prompted to return `{ "claims": [...] }`. This schema validates
 * that structure at runtime — malformed claims (missing fields, wrong types)
 * are silently dropped by the `.array()` parse, so downstream code always
 * gets well-formed `ExtractedClaim` objects.
 */
export const ClaimExtractionResponseSchema = z.object({
  claims: z.array(
    z.object({
      claim: z.string(),
      passCondition: z.string(),
    }),
  ),
});

/**
 * Result of running the LLM claim extraction.
 * Includes the validated claims plus token usage for cost tracking.
 */
export interface ClaimExtractionResult {
  claims: ExtractedClaim[];
  /** Number of input tokens consumed by the LLM call. */
  inputTokens: number;
  /** Number of output tokens produced by the LLM call. */
  outputTokens: number;
}
