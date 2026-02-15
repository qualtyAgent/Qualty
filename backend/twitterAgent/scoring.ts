// ============================================
// scoring.ts — Tweet scoring and filtering
// ============================================
// Scores tweets by relevance to feature/utility detection and selects
// the top N for LLM analysis. Uses regex patterns to boost signal
// (feature announcements, tool descriptions) and penalize noise
// (engagement farming, memes, price talk).

// Config constants
import { TWEETS_TO_LLM, MIN_TWEET_LENGTH } from "./config";

// Local types
import { SocialDataTweet, LogFn } from "./types";

// ============================================
// Noise patterns — Penalize engagement farming tweets
// ============================================
// These regex patterns match common crypto engagement farming phrases.
// Tweets containing these get a -3 score penalty each.
// "gm", "lfg", "wagmi", etc. rarely contain useful feature info.
const NOISE_PATTERNS = [
  /^gm\b/i,
  /\blfg\b/i,
  /\bwagmi\b/i,
  /\bngmi\b/i,
  /\bnfa\b/i,
  /\bdyor\b/i,
  /\brain\b/i,
  /\bpump(ing|ed)?\b/i,
  /\bdump(ing|ed)?\b/i,
  /\bmoon(ing|ed)?\b/i,
  /\bhodl/i,
  /\bairdrop/i,
  /\bgiveaway/i,
  /\blike\s*(and|&)\s*(rt|retweet|follow)/i,
  /\bfollow\s*(and|&)\s*(rt|retweet|like)/i,
  /\brt\s*(and|&)\s*(follow|like)/i,
];

// ============================================
// Signal patterns — Boost tweets describing features/utility
// ============================================
// These regex patterns match words that suggest a tweet is describing
// a real product feature, tool, or technical capability.
// Each match adds +1.5 to the tweet's score.
const SIGNAL_PATTERNS = [
  /\bfeature/i,
  /\bwidget/i,
  /\btool/i,
  /\bintegrat/i,
  /\bdashboard/i,
  /\bcustomiz/i,
  /\blaunch(ing|ed)?\b/i,
  /\breleas(ing|ed)?\b/i,
  /\bupdat(e|ing|ed)\b/i,
  /\bbuild(ing)?\b/i,
  /\bship(ping|ped)?\b/i,
  /\bapi\b/i,
  /\bbot\b/i,
  /\balert/i,
  /\btrack(er|ing)?\b/i,
  /\banalytics/i,
  /\bswap/i,
  /\bstake/i,
  /\bstaking/i,
  /\byield/i,
  /\bvault/i,
  /\bliquid/i,
  /\bbridge/i,
  /\bwallet/i,
  /\bon-chain/i,
  /\bsmart\s*contract/i,
  /\bopen[\s-]?source/i,
  /\bhow\s+(it|to)\b/i,
  /\bthread\b/i,
  /\bhere'?s\s+(how|what)/i,
  /\bannouncing/i,
  /\bintroduc(e|ing)/i,
  /\bnew:/i,
];

// Simple URL detection pattern — tweets with links get a small boost
// because they're more likely to reference a real product page.
const URL_PATTERN = /https?:\/\/\S+/;

// ============================================
// scoreTweet — Calculate relevance score for a single tweet
// ============================================
// Higher scores = more likely to contain useful feature information.
// Score components:
//   - Length: longer tweets get up to +6 (caps at 300 chars)
//   - Signal words: +1.5 each (feature, widget, tool, etc.)
//   - Noise words: -3 each (gm, lfg, airdrop, etc.)
//   - URL present: +1
//   - Multi-line: +1.5 (thread-style tweets tend to be more informative)
function scoreTweet(text: string): number {
  let score = 0;

  // Length bonus — longer tweets tend to be more substantive.
  // Caps at 6 points (around 300 chars).
  score += Math.min(text.length / 50, 6);

  // Signal word bonuses — each matching pattern adds 1.5 points
  for (const pattern of SIGNAL_PATTERNS) {
    if (pattern.test(text)) score += 1.5;
  }

  // Noise word penalties — each matching pattern subtracts 3 points
  for (const pattern of NOISE_PATTERNS) {
    if (pattern.test(text)) score -= 3;
  }

  // URL bonus — tweets with links are more likely to reference real products
  if (URL_PATTERN.test(text)) score += 1;

  // Multi-line bonus — thread-style tweets with line breaks tend to be
  // more detailed feature descriptions rather than one-liners.
  const lineBreaks = text.split("\n").length - 1;
  if (lineBreaks >= 2) score += 1.5;

  return score;
}

// ============================================
// processTweets — Filter, score, sort, and select top tweets
// ============================================
// Takes raw tweets from the SocialData API and returns the top N most
// relevant tweet texts for LLM analysis. Pipeline:
//   1. Remove retweets and quote tweets (we only want original content)
//   2. Filter by minimum length
//   3. Score each tweet
//   4. Sort by score (highest first)
//   5. Take top TWEETS_TO_LLM tweets
export function processTweets(raw: SocialDataTweet[], log: LogFn): string[] {
  // Step 1: Remove retweets and quote tweets — we want original content only
  const originals = raw.filter((t) => !t.retweeted_status && !t.is_quote_status);
  const rtCount = raw.length - originals.length;
  log(`Processing: ${raw.length} raw → ${originals.length} originals (${rtCount} RTs/quotes removed)`);

  // Step 2: Extract text and filter by minimum length + Step 3: Score
  const scored: { text: string; score: number }[] = [];
  for (const t of originals) {
    const text = (t.full_text || t.text || "").trim();
    if (text.length >= MIN_TWEET_LENGTH) {
      scored.push({ text, score: scoreTweet(text) });
    }
  }

  // Step 4: Sort by score (highest relevance first)
  scored.sort((a, b) => b.score - a.score);

  const tooShort = originals.length - scored.length;
  log(
    `Scoring: ${originals.length} tweets → ${scored.length} passed length filter (${tooShort} under ${MIN_TWEET_LENGTH} chars)`,
  );

  // Step 5: Take the top N tweets
  const best = scored.slice(0, TWEETS_TO_LLM).map((t) => t.text);

  // Log score range for debugging
  if (scored.length > 0) {
    const topScore = scored[0].score.toFixed(1);
    const bottomScore = scored[scored.length - 1].score.toFixed(1);
    log(`Score range: ${topScore} (best) → ${bottomScore} (worst), sending top ${best.length} to LLM`);
  }

  console.log(`[X] ${originals.length} originals → ${scored.length} after length filter → ${best.length} sent to LLM`);

  return best;
}
