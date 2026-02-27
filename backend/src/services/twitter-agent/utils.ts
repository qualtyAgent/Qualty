/**
 * Shared utilities for the Twitter agent.
 *
 * Small helper functions used across multiple twitter agent files.
 */

import { Logger } from '@nestjs/common';

import { SseContext } from '../../utils/sse-context';
import { MAX_RETRIES, RETRY_BASE_DELAY, RETRYABLE_STATUS_CODES } from './config';
import { SocialDataTweet } from './types';

/** Module-level NestJS logger — works with custom loggers set via `app.useLogger()`. */
const logger = new Logger('TwitterAgent');

/**
 * Retry wrapper with exponential backoff.
 *
 * Wraps an async function and retries it on transient failures (network errors, 5xx).
 * Non-retryable status codes (400, 401, 403, 404) fail immediately.
 * Exponential backoff: 500 ms → 1 000 ms → 2 000 ms between attempts.
 *
 * @param fn    - Async function to execute (and potentially retry).
 * @param label - Human-readable label for log messages (e.g. `"SocialData /twitter/user"`).
 * @returns The resolved value of `fn`.
 *
 * @example
 * const data = await withRetry(() => fetch(url), "SocialData /twitter/user");
 */
export const withRetry = async <T>(fn: () => Promise<T>, label: string): Promise<T> => {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastError = err;

      // Check if this error has an HTTP status code that we should NOT retry
      // (e.g., 404 Not Found, 401 Unauthorized — retrying won't help)
      const status = err.status ?? err.statusCode;
      if (typeof status === 'number' && !RETRYABLE_STATUS_CODES.has(status)) {
        throw err;
      }

      // If we've used all retries, break out and throw
      if (attempt === MAX_RETRIES - 1) break;

      // Exponential backoff: 500ms, 1000ms, 2000ms
      const delay = RETRY_BASE_DELAY * Math.pow(2, attempt);
      logger.warn(`${label} attempt ${attempt + 1} failed: ${err.message} — retrying in ${delay}ms`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  throw lastError!;
};

/**
 * X/Twitter URL paths that are NOT user profiles.
 *
 * e.g., x.com/search, x.com/settings, x.com/home — these look like handles
 * in the URL but are actually platform pages.
 */
const NON_HANDLE_PATHS = new Set([
  'i',
  'intent',
  'search',
  'home',
  'explore',
  'notifications',
  'messages',
  'settings',
  'hashtag',
  'compose',
]);

/**
 * Parses an X/Twitter handle from a URL or raw text.
 *
 * Accepts various formats:
 * - `"https://x.com/uniswap"`      → `"uniswap"`
 * - `"https://twitter.com/@dex"`    → `"dex"`
 * - `"@uniswap"`                    → `"uniswap"`
 * - `"uniswap"`                     → `"uniswap"`
 *
 * @param twitterUrl - URL or raw handle string to parse.
 * @returns The extracted handle (without `@`), or `null` if the input points
 *          to a non-profile page (search, settings, etc.) or can't be parsed.
 */
export const extractHandle = (twitterUrl: string): string | null => {
  // Try to match a full URL like https://x.com/uniswap or https://twitter.com/@dex
  const match = twitterUrl.match(/(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/(@?[\w]+)/i);
  if (match) {
    // Strip leading @ if present
    const handle = match[1].replace(/^@/, '');

    // Filter out platform pages that look like handles
    if (NON_HANDLE_PATHS.has(handle.toLowerCase())) return null;

    return handle;
  }

  // Fallback: treat the input as a raw handle (with optional @ prefix).
  // Valid Twitter handles are 1-15 word characters.
  const clean = twitterUrl.trim().replace(/^@/, '');
  if (/^[\w]{1,15}$/.test(clean)) return clean;

  return null;
};

/**
 * Extracts text from all tweets for LLM consumption.
 *
 * Takes raw tweets from the SocialData API and returns every tweet's text.
 * No filtering, no scoring, no ranking — all tweets go to the LLM.
 * Only skips tweets with completely empty text after trimming.
 *
 * Sorts newest-first for stable ordering, then deduplicates by normalized
 * text so repeated timeline/search rows don't add prompt noise.
 *
 * @param raw - Raw tweets from SocialData's search or timeline endpoints.
 * @returns Array of unique tweet text strings, newest first.
 */
export const processTweets = (raw: SocialDataTweet[]): string[] => {
  // Stabilize ordering across runs:
  // 1) newer tweets first by tweet_created_at
  // 2) deterministic fallback by tweet ID when timestamps are missing/equal
  const sorted = [...raw].sort((a, b) => {
    const aTime = Date.parse(a.tweet_created_at || '');
    const bTime = Date.parse(b.tweet_created_at || '');
    const aHasTime = Number.isFinite(aTime);
    const bHasTime = Number.isFinite(bTime);

    if (aHasTime && bHasTime && aTime !== bTime) return bTime - aTime;
    if (aHasTime !== bHasTime) return bHasTime ? 1 : -1;

    const aId = (a.id_str || String(a.id || '')).toString();
    const bId = (b.id_str || String(b.id || '')).toString();
    if (aId === bId) return 0;
    return aId < bId ? 1 : -1;
  });

  // Deduplicate by normalized text so duplicated timeline/search rows
  // don't add random prompt noise for claim extraction.
  const seen = new Set<string>();
  const texts: string[] = [];
  let droppedDuplicates = 0;

  for (const tweet of sorted) {
    const text = (tweet.full_text || tweet.text || '').trim();
    if (text.length === 0) continue;

    const normalized = text.toLowerCase().replace(/\s+/g, ' ').trim();
    if (seen.has(normalized)) {
      droppedDuplicates++;
      continue;
    }

    seen.add(normalized);
    texts.push(text);
  }

  SseContext.getInstance().sendLog(
    `Prepared ${texts.length} unique ${texts.length === 1 ? 'tweet' : 'tweets'} for analysis`,
  );
  logger.log(
    `${raw.length} raw tweets → ${texts.length} unique texts sent to LLM ` +
      `(dropped ${droppedDuplicates} duplicate text entries)`,
  );

  return texts;
};
