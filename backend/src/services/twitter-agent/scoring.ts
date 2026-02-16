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
  // Extract text from every tweet — full_text is preferred, fall back to text.
  // RTs show up as "RT @user: original text" in full_text, which is fine.
  // Quote tweets include the user's commentary in full_text.
  const texts = raw.map((t) => (t.full_text || t.text || '').trim()).filter((text) => text.length > 0);

  log(`Processing: ${raw.length} raw tweets → ${texts.length} with text (sending all to LLM)`);
  console.log(`[X] ${raw.length} raw tweets → ${texts.length} sent to LLM (no filtering)`);

  return texts;
}
