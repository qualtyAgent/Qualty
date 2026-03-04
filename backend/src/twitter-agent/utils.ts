/**
 * Shared utilities for the Twitter agent.
 *
 * Pure helper functions used by {@link TwitterAgentService}.
 * These have no side effects and no dependencies on singletons,
 * making them easy to test in isolation.
 */

import { SocialDataTweet } from './types';

// ── Handle extraction ────────────────────────────────────────────────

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
 *
 * @example
 * extractHandle('https://x.com/uniswap')         // 'uniswap'
 * extractHandle('https://twitter.com/@dex')       // 'dex'
 * extractHandle('https://x.com/search')           // null (platform page)
 * extractHandle('@uniswap')                       // 'uniswap'
 */
export const extractHandle = (twitterUrl: string): string | null => {
  const match = twitterUrl.match(/(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/(@?[\w]+)/i);
  if (match) {
    const handle = match[1].replace(/^@/, '');
    if (NON_HANDLE_PATHS.has(handle.toLowerCase())) return null;
    return handle;
  }

  // Fallback: treat the input as a raw handle (with optional @ prefix).
  // Valid Twitter handles are 1-15 word characters.
  const clean = twitterUrl.trim().replace(/^@/, '');
  if (/^[\w]{1,15}$/.test(clean)) return clean;

  return null;
};

// ── Tweet processing ─────────────────────────────────────────────────

/**
 * Extracts and deduplicates tweet text for LLM consumption.
 *
 * Takes raw tweets from the SocialData API and returns every tweet's text.
 * No filtering, no scoring, no ranking — all tweets go to the LLM.
 * Only skips tweets with completely empty text after trimming.
 *
 * Sorts newest-first for stable ordering, then deduplicates by normalized
 * text so repeated timeline/search rows don't add prompt noise.
 *
 * @param raw - Raw tweets from SocialData's search or timeline endpoints.
 * @returns `{ texts, droppedDuplicates }` — unique tweet texts (newest first)
 *          and the number of duplicates removed (for logging).
 */
export const deduplicateTweets = (raw: SocialDataTweet[]): { texts: string[]; droppedDuplicates: number } => {
  // Stabilize ordering across runs:
  // 1) newer tweets first by tweet_created_at
  // 2) deterministic fallback by tweet ID when timestamps are missing/equal
  const sorted = [...raw].sort((a, b) => {
    const aTime = Date.parse(a.tweet_created_at || '');
    const bTime = Date.parse(b.tweet_created_at || '');
    const aHasTime = Number.isFinite(aTime);
    const bHasTime = Number.isFinite(bTime);

    // Both have valid timestamps — newest first
    if (aHasTime && bHasTime && aTime !== bTime) return bTime - aTime;
    // One has a timestamp and the other doesn't — prefer the one with a timestamp
    if (aHasTime !== bHasTime) return bHasTime ? 1 : -1;

    // Fallback to tweet ID for deterministic ordering.
    // id_str is preferred (string comparison), with String(id) as fallback
    // for unvalidated API responses where id_str might be missing.
    const aId = a.id_str || String(a.id);
    const bId = b.id_str || String(b.id);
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

    // Case-insensitive + whitespace-normalized comparison
    const normalized = text.toLowerCase().replace(/\s+/g, ' ').trim();
    if (seen.has(normalized)) {
      droppedDuplicates++;
      continue;
    }

    seen.add(normalized);
    texts.push(text);
  }

  return { texts, droppedDuplicates };
};
