// ============================================
// scoring.ts — Tweet text extraction
// ============================================
// Extracts raw text from all fetched tweets (RTs, quotes, short tweets
// included) and passes them through to the LLM with no filtering or scoring.

import { LogFn } from '../../types/common';
import { SocialDataTweet } from './types';

// ============================================
// processTweets — Extract text from all tweets
// ============================================
// Takes raw tweets from the SocialData API and returns every tweet's text.
// No filtering, no scoring, no ranking — all tweets go to the LLM.
// Only skips tweets with completely empty text after trimming.
export function processTweets(raw: SocialDataTweet[], log: LogFn): string[] {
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

  log(
    `Processing: ${raw.length} raw tweets → ${texts.length} unique text tweets ` +
      `(dropped ${droppedDuplicates} duplicate text entries)`,
  );
  console.log(
    `[X] ${raw.length} raw tweets → ${texts.length} unique texts sent to LLM ` +
      `(dropped ${droppedDuplicates} duplicate text entries)`,
  );

  return texts;
}
