/**
 * Shared utilities for the Twitter agent.
 *
 * Pure helper functions used by {@link TwitterAgentService}.
 * These have no side effects and no dependencies on singletons,
 * making them easy to test in isolation.
 */

import { SocialDataTweet } from './types';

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
