/**
 * SocialData API service.
 *
 * NestJS-injectable service for all communication with the SocialData.tools API:
 * profile fetching, tweet search (parallel date-range chunks), and sequential
 * timeline fallback for shadow-banned accounts.
 *
 * SocialData is a paid API that provides X/Twitter data — user profiles,
 * tweets, and search results. It charges per item returned ($0.0002/item).
 *
 * Uses axios with axios-retry for automatic retry on 429 / 5xx with
 * exponential backoff, and built-in timeout handling.
 */

import { Injectable, Logger } from '@nestjs/common';
import axios, { AxiosInstance } from 'axios';
import axiosRetry from 'axios-retry';

import { CONFIG } from '../config';
import { MetricsRecorder } from '../infrastructure/metrics/metrics';
import { SseContext } from '../utils/sse-context';
import { SocialDataPage, SocialDataRawTwitterProfileSchema, SocialDataTweet, SocialDataTwitterProfile } from './types';

/**
 * Thrown when SocialData is unavailable in a way that should surface as
 * `service_error` rather than `no_claims`. Covers three cases:
 *   - HTTP 402 (Payment Required): our prepaid balance is exhausted.
 *   - HTTP 5xx after axios-retry exhausts (~2s of consecutive failures):
 *     the upstream itself is sick.
 *   - Network failure after retries (ECONNRESET, ETIMEDOUT, ENOTFOUND, etc):
 *     the upstream is unreachable.
 *
 * The pipeline catches this to surface a generic "service issue" to users
 * and to fire a rate-limited dev alert, instead of silently bucketing the
 * affected token as `no_claims`.
 */
export class SocialDataUnavailableError extends Error {
  constructor() {
    super('SocialData upstream unavailable');
    this.name = 'SocialDataUnavailableError';
  }
}

/**
 * Returns `true` for upstream conditions that should surface as `service_error`:
 * 402 (credits), post-retry 5xx, or post-retry network failure. 4xx other than
 * 402 (e.g. 401/403/404) returns `false` so callers fall back to the existing
 * "return null" path (account doesn't exist, auth misconfigured, etc.).
 */
const isUpstreamUnavailable = (err: unknown): boolean => {
  if (!axios.isAxiosError(err)) return false;
  const status = err.response?.status;
  if (status === 402) return true;
  if (status !== undefined && status >= 500 && status < 600) return true;
  // No response received: network failure, timeout, DNS, connection refused.
  // axios sets `.code` (ECONNRESET, ETIMEDOUT, ENOTFOUND, ECONNABORTED, etc.)
  if (err.response === undefined && err.code !== undefined) return true;
  return false;
};

/**
 * Valkey key set whenever the pipeline catches a {@link SocialDataUnavailableError}.
 * Read by the public API to surface `service_error` to non-SSE consumers (e.g. the
 * browser extension) without persisting the failure on the token row.
 *
 * TTL is short and refreshed on every observed outage; when SocialData recovers,
 * the key naturally expires within {@link SOCIALDATA_OUTAGE_TTL_SECONDS}.
 */
export const SOCIALDATA_OUTAGE_KEY = 'socialdata:outage-active';

/** Seconds the outage indicator stays active after the most recent unavailable response. */
export const SOCIALDATA_OUTAGE_TTL_SECONDS = 300;

@Injectable()
export class SocialDataService {
  private readonly logger = new Logger(SocialDataService.name);
  private readonly client: AxiosInstance;

  constructor() {
    // Create a pre-configured axios instance with auth headers and timeout.
    // axios-retry wraps the instance to automatically retry on transient failures.
    this.client = axios.create({
      baseURL: CONFIG.twitter.socialDataApiUrl,
      timeout: CONFIG.twitter.fetchTimeoutMs,
      headers: {
        Authorization: `Bearer ${CONFIG.twitter.socialDataApiKey}`,
        Accept: 'application/json',
      },
    });

    axiosRetry(this.client, {
      retries: 3,
      // Exponential delay: ~300ms, ~600ms, ~1200ms (with jitter)
      retryDelay: axiosRetry.exponentialDelay,
      // Retry on network errors, idempotent request errors, and rate limits
      retryCondition: (error) => axiosRetry.isNetworkOrIdempotentRequestError(error) || error.response?.status === 429,
    });
  }

  /**
   * Fetches a user profile by Twitter handle.
   *
   * Returns a simplified profile object with just the fields we need,
   * or `null` if the profile can't be fetched (account doesn't exist,
   * suspended, Zod validation fails, etc.).
   *
   * Throws {@link SocialDataUnavailableError} when SocialData returns
   * HTTP 402 (credits exhausted) so the pipeline can surface a service
   * outage instead of falsely reporting "no claims".
   *
   * @param handle - Twitter handle (without `@`).
   */
  async fetchProfile(handle: string): Promise<SocialDataTwitterProfile | null> {
    try {
      const { data: raw } = await this.client.get(`/twitter/user/${encodeURIComponent(handle)}`);

      // Validate the raw API response with Zod to catch unexpected shape changes early
      const parsed = SocialDataRawTwitterProfileSchema.safeParse(raw);
      if (!parsed.success) {
        this.logger.error(`Profile validation failed for @${handle}: ${parsed.error.message}`);
        return null;
      }

      const user = parsed.data;
      return {
        id: user.id_str || String(user.id),
        // Empty bio string → undefined (account has no bio set)
        bio: user.description || undefined,
        followers: user.followers_count,
        totalTweets: user.statuses_count,
        createdAt: user.created_at,
      };
    } catch (err: any) {
      if (isUpstreamUnavailable(err)) {
        MetricsRecorder.getInstance().incSocialDataUnavailable();
        this.logger.error(`SocialData unavailable on profile fetch for @${handle}: ${err.message}`);
        throw new SocialDataUnavailableError();
      }
      this.logger.error(`Profile fetch failed for @${handle}: ${err.message}`);
      return null;
    }
  }

  /**
   * Orchestrates parallel search + timeline fetch and merges results.
   *
   * Runs both concurrently, then deduplicates by tweet ID.
   * The search endpoint uses date-range chunking for speed.
   * The timeline endpoint catches tweets that search misses
   * (common with newer or partially-indexed accounts).
   *
   * Throws {@link SocialDataUnavailableError} when any underlying fetch
   * encounters HTTP 402 - credits can run out between profile fetch and
   * tweet fetch, so the whole call chain has to surface the failure rather
   * than silently returning fewer tweets and being mis-classified as
   * "no claims".
   *
   * @param handle  - Twitter handle to search for.
   * @param profile - Profile returned by {@link fetchProfile}.
   */
  async fetchAllTweets(handle: string, profile: SocialDataTwitterProfile): Promise<SocialDataTweet[]> {
    // If the profile says the account has no tweets, skip fetching entirely
    if (profile.totalTweets === 0) return [];

    // Run parallel search and timeline fetch at the same time
    const [searchTweets, timelineTweets] = await Promise.all([
      this.fetchTweetsParallel(handle, profile.createdAt),
      this.fetchTweetsFallback(profile.id),
    ]);

    this.logger.log(`Search found ${searchTweets.length} tweets, timeline found ${timelineTweets.length} tweets`);

    // Merge both sources and deduplicate by tweet ID.
    // Timeline tweets first (they tend to be more complete),
    // then search tweets to fill in anything the timeline missed.
    const seen = new Set<string>();
    const merged: SocialDataTweet[] = [];

    for (const t of [...timelineTweets, ...searchTweets]) {
      const id = t.id_str || String(t.id);
      if (!seen.has(id)) {
        seen.add(id);
        merged.push(t);
      }
    }

    const dupes = searchTweets.length + timelineTweets.length - merged.length;
    if (dupes > 0) this.logger.log(`Deduped: ${dupes} duplicate tweet${dupes === 1 ? '' : 's'} removed after merge`);
    this.logger.log(
      `Merged: ${merged.length} unique tweets (search: ${searchTweets.length}, timeline: ${timelineTweets.length})`,
    );

    return merged;
  }

  // ── Private helpers ──────────────────────────────────────────────────

  /**
   * Fetches tweets for one date range via the search endpoint.
   *
   * Paginates up to `pagesPerChunk` pages using cursor pagination.
   * Each page typically returns ~20 tweets.
   */
  private async fetchSearchChunk(handle: string, sinceDate: string, untilDate: string): Promise<SocialDataTweet[]> {
    const tweets: SocialDataTweet[] = [];
    let cursor: string | null = null;

    const query = `from:${handle} since:${sinceDate} until:${untilDate}`;

    for (let page = 0; page < CONFIG.twitter.pagesPerChunk; page++) {
      try {
        const params = new URLSearchParams({ query, type: 'Latest' });
        if (cursor) params.set('cursor', cursor);

        const { data } = await this.client.get<SocialDataPage>(`/twitter/search?${params.toString()}`);
        const pageTweets = data.tweets || [];

        if (pageTweets.length === 0) break;
        tweets.push(...pageTweets);

        if (!data.next_cursor) break;
        cursor = data.next_cursor;
      } catch (err: any) {
        if (isUpstreamUnavailable(err)) {
          MetricsRecorder.getInstance().incSocialDataUnavailable();
          this.logger.error(`SocialData unavailable on search chunk ${sinceDate}→${untilDate}: ${err.message}`);
          throw new SocialDataUnavailableError();
        }
        this.logger.error(`Search chunk ${sinceDate}→${untilDate} page ${page} failed: ${err.message}`);
        break;
      }
    }

    return tweets;
  }

  /**
   * Fetches tweets using parallel date-range chunks.
   *
   * Splits the account's tweet history into equal date ranges and fetches
   * them simultaneously. Much faster than sequential pagination because
   * we make N API calls at once instead of waiting for each page.
   *
   * Uses the account's creation date to size the search window —
   * young accounts get tighter chunks so all parallel fetches return useful data.
   * Lookback is capped at 2 years — older tweets are rarely relevant.
   */
  private async fetchTweetsParallel(handle: string, createdAt: string): Promise<SocialDataTweet[]> {
    const sse = SseContext.getInstance();
    const now = new Date();

    // Cap the lookback at 2 years
    const maxLookbackMs = 2 * 365 * 24 * 60 * 60 * 1000;
    const createdDate = new Date(createdAt);
    const accountAgeMs = createdDate.getTime() > 0 ? now.getTime() - createdDate.getTime() : maxLookbackMs;
    const lookbackMs = Math.min(accountAgeMs, maxLookbackMs);
    const startTime = new Date(now.getTime() - lookbackMs);

    // Human-readable window string for logging
    const windowDays = Math.round(lookbackMs / (24 * 60 * 60 * 1000));
    const windowStr =
      lookbackMs >= maxLookbackMs
        ? '2yr cap'
        : windowDays >= 30
          ? `${Math.round(windowDays / 30)}mo`
          : `${windowDays}d`;
    sse.sendLog('Fetching tweets from X');
    this.logger.log(`Fetching tweets in ${CONFIG.twitter.parallelChunks} parallel chunks (${windowStr} window)`);

    // Split the time window into equal chunks
    const chunkMs = lookbackMs / CONFIG.twitter.parallelChunks;
    const chunks: { since: string; until: string }[] = [];

    for (let i = 0; i < CONFIG.twitter.parallelChunks; i++) {
      const chunkStart = new Date(startTime.getTime() + i * chunkMs);
      const chunkEnd = new Date(startTime.getTime() + (i + 1) * chunkMs);
      chunks.push({
        since: chunkStart.toISOString().split('T')[0],
        until: chunkEnd.toISOString().split('T')[0],
      });
    }

    chunks.forEach((c, i) => this.logger.log(`Chunk ${i + 1}: ${c.since} → ${c.until}`));

    // Fire all chunks in parallel. fetchSearchChunk catches transient errors
    // internally and resolves with whatever tweets it collected - so most
    // failures don't reject. The single exception is HTTP 402 (credits
    // exhausted), which throws SocialDataUnavailableError so the whole
    // pipeline can short-circuit to a service_error response.
    const results = await Promise.all(chunks.map((c) => this.fetchSearchChunk(handle, c.since, c.until)));

    // Log results for each chunk (server-only debug info)
    results.forEach((tweets, i) => this.logger.log(`Chunk ${i + 1}: ${tweets.length} tweets`));

    // Merge and deduplicate — tweets at chunk boundaries might appear in both chunks
    const merged = results.flat();
    const seen = new Set<string>();
    const allTweets: SocialDataTweet[] = [];
    for (const t of merged) {
      const id = t.id_str || String(t.id);
      if (!seen.has(id)) {
        seen.add(id);
        allTweets.push(t);
      }
    }

    const dupes = merged.length - allTweets.length;
    if (dupes > 0) this.logger.log(`Deduplicated: removed ${dupes} duplicate tweet${dupes === 1 ? '' : 's'}`);

    this.logger.log(`Parallel search fetched ${merged.length} tweets (${dupes} duplicates removed)`);
    return allTweets;
  }

  /**
   * Sequential timeline pagination fallback.
   *
   * Fallback for accounts where the search API returns 0 results.
   * This happens with shadow-banned accounts where `from:handle` search
   * is empty, but the timeline API still works.
   */
  private async fetchTweetsFallback(userId: string): Promise<SocialDataTweet[]> {
    const allTweets: SocialDataTweet[] = [];
    let cursor: string | null = null;

    this.logger.log(`Falling back to sequential timeline fetch for user ${userId}`);

    for (let page = 0; page < CONFIG.twitter.fallbackMaxPages; page++) {
      try {
        const path: string = cursor
          ? `/twitter/user/${userId}/tweets?cursor=${encodeURIComponent(cursor)}`
          : `/twitter/user/${userId}/tweets`;

        const { data } = await this.client.get<SocialDataPage>(path);
        const tweets = data.tweets || [];

        if (tweets.length === 0) break;
        allTweets.push(...tweets);

        if (!data.next_cursor) break;
        cursor = data.next_cursor;
      } catch (err: any) {
        if (isUpstreamUnavailable(err)) {
          MetricsRecorder.getInstance().incSocialDataUnavailable();
          this.logger.error(`SocialData unavailable on timeline fallback for user ${userId}: ${err.message}`);
          throw new SocialDataUnavailableError();
        }
        this.logger.error(`Fallback page ${page} failed for ${userId}: ${err.message}`);
        break;
      }
    }

    this.logger.log(`Fallback fetched ${allTweets.length} tweets across ${CONFIG.twitter.fallbackMaxPages} max pages`);
    return allTweets;
  }
}
