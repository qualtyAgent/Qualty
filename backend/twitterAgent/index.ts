// ============================================
// index.ts — Twitter agent entry point
// ============================================
// Main export: analyzeTwitter() — the function called by the server
// to extract utility claims from a token's X/Twitter account.
//
// Pipeline:
//   1. Extract handle from the Twitter URL
//   2. Fetch profile from SocialData
//   3. Fetch tweets (parallel chunks + fallback)
//   4. Score and filter tweets for relevance
//   5. Send top tweets to Claude Sonnet for claim extraction
//   6. Calculate cost breakdown
//   7. Return structured TwitterAnalysis result

// Config constants
import { SOCIALDATA_KEY, SOCIALDATA_COST_PER_ITEM, SONNET_INPUT_RATE, SONNET_OUTPUT_RATE } from "./config";

// Local types — re-export LogFn so backend/index.ts can import it from here
import { LogFn, noop } from "./types";
export type { LogFn };

// Utilities
import { extractHandle } from "./utils";

// SocialData API layer
import { fetchProfile, fetchAllTweets } from "./socialData";

// Tweet scoring and filtering
import { processTweets } from "./scoring";

// LLM claim extraction
import { buildUserMessage, extractClaimsWithModel } from "./prompt";

// Shared types from the backend root
import { TwitterAnalysis, CostBreakdown } from "../types";

// ============================================
// analyzeTwitter — Main export
// ============================================
// Takes a Twitter URL (or handle), fetches the account's profile and tweets,
// scores and filters the tweets, sends the best ones to Claude Sonnet for
// structured claim extraction, and returns the full analysis result.
//
// Returns null if:
//   - SOCIALDATA_API_KEY is not set (skips analysis entirely)
//   - Handle can't be extracted from the URL
//   - Profile fetch fails (account doesn't exist, suspended, etc.)
//   - No quality content found (no bio + no tweets passing filters)
//
// The optional `log` callback sends progress updates that the server
// streams to the frontend via SSE (Server-Sent Events).
export async function analyzeTwitter(twitterUrl: string, log: LogFn = noop): Promise<TwitterAnalysis | null> {
  // Check if the API key is configured — without it, we can't fetch any data
  if (!SOCIALDATA_KEY) {
    log("SOCIALDATA_API_KEY not set — skipping X analysis");
    console.warn("[X] SOCIALDATA_API_KEY not set, skipping analysis");
    return null;
  }

  // Extract the Twitter handle from the URL or raw input
  const handle = extractHandle(twitterUrl);
  if (!handle) {
    log(`Could not extract handle from "${twitterUrl}"`);
    return null;
  }

  // ---- 1. Fetch profile ----
  log(`Fetching @${handle} profile...`);
  const profile = await fetchProfile(handle);
  if (!profile) {
    log(`Could not fetch profile for @${handle}`);
    return null;
  }
  log(`@${handle}: ${profile.followers.toLocaleString()} followers, ${profile.totalTweets.toLocaleString()} tweets`);

  // ---- 2. Fetch tweets ----
  // Uses parallel date-range chunks via the search endpoint.
  // Falls back to sequential timeline pagination if search returns nothing
  // (shadow-banned accounts where from:handle search is empty).
  const { tweets: allTweets } = await fetchAllTweets(handle, profile.id, profile.totalTweets, profile.createdAt, log);
  log(`Fetched ${allTweets.length} raw tweets total`);

  // ---- 3. Score and filter tweets ----
  const best = processTweets(allTweets, log);

  // If there's nothing to analyze (no tweets + no bio), skip LLM call
  if (best.length === 0 && !profile.bio) {
    log("No quality content found — skipping LLM analysis");
    return null;
  }

  // ---- 4. Send to Claude Sonnet for claim extraction ----
  const userMessage = buildUserMessage(profile.bio, best);

  log("Sending tweets to Sonnet 4.5...");
  const sonnetResult = await extractClaimsWithModel("claude-sonnet-4-5-20250929", userMessage);
  log(
    `Sonnet: ${sonnetResult.claims.length} claims (${sonnetResult.inputTokens} in / ${sonnetResult.outputTokens} out tokens)`,
  );

  // ---- 5. Build cost breakdown ----
  // SocialData charges per ITEM returned: $0.0002 per tweet + $0.0002 for the profile.
  const socialDataCost = (1 + allTweets.length) * SOCIALDATA_COST_PER_ITEM;

  // Sonnet cost: input tokens * $3/1M + output tokens * $15/1M
  const sonnetCost = sonnetResult.inputTokens * SONNET_INPUT_RATE + sonnetResult.outputTokens * SONNET_OUTPUT_RATE;

  const cost: CostBreakdown = {
    socialData: socialDataCost,
    sonnet: sonnetCost,
    total: socialDataCost + sonnetCost,
  };

  const costStr =
    `Cost: $${cost.total.toFixed(4)} — ` + `SocialData $${socialDataCost.toFixed(4)}, Sonnet $${sonnetCost.toFixed(4)}`;
  console.log(`[X] ${costStr}`);
  log(costStr);

  // ---- 6. Return the full analysis result ----
  return {
    handle,
    bio: profile.bio,
    followers: profile.followers,
    claims: sonnetResult.claims,
    tweetsUsed: best, // The top-ranked tweets that were sent to the LLM
    cost,
  };
}
