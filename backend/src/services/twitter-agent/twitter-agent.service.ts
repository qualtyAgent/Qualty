/**
 * Twitter agent NestJS service.
 *
 * Entry point for the claim extraction pipeline. Takes a Twitter URL,
 * fetches the account's profile and tweets via SocialData, sends them
 * to LLM for structured claim extraction, and returns the
 * full analysis result with cost breakdown.
 *
 * Pipeline:
 *   1. Extract handle from the Twitter URL
 *   2. Fetch profile from SocialData
 *   3. Fetch tweets (parallel chunks + fallback)
 *   4. Extract text from all tweets (no filtering)
 *   5. Send all tweets to LLM for claim extraction
 *   6. Calculate cost breakdown
 *   7. Return structured TwitterAnalysisResult object
 */

import { Injectable, Logger } from '@nestjs/common';

import { CostBreakdown } from '../../types/cost';
import { TwitterAnalysisResult } from '../../types/twitter';
import { SseContext } from '../../utils/sse-context';
import { buildUserMessage, extractClaimsWithModel } from './claimExtraction';
import { SOCIALDATA_COST_PER_ITEM, SOCIALDATA_KEY, SONNET_INPUT_RATE, SONNET_OUTPUT_RATE } from './config';
import { fetchAllTweets, fetchTwitterProfile } from './socialData';
import { extractHandle, processTweets } from './utils';

@Injectable()
export class TwitterAgentService {
  private readonly logger = new Logger(TwitterAgentService.name);

  /**
   * Analyzes a token's X/Twitter account for utility claims.
   *
   * Returns `null` if:
   * - `SOCIALDATA_API_KEY` is not set (skips analysis entirely)
   * - Handle can't be extracted from the URL
   * - Profile fetch fails (account doesn't exist, suspended, etc.)
   * - No quality content found (no bio + no tweets passing filters)
   *
   * @param twitterUrl - Twitter/X URL or raw handle to analyze.
   * @returns Full analysis result with claims and cost, or `null` on skip.
   */
  async analyze(twitterUrl: string): Promise<TwitterAnalysisResult | null> {
    // sse.sendLog() → user-facing messages in the frontend activity panel.
    // this.logger → server-only debugging info (follower counts, costs, etc.).
    const sse = SseContext.getInstance();

    // Check if the API key is configured — without it, we can't fetch any data
    if (!SOCIALDATA_KEY) {
      this.logger.warn('SOCIALDATA_API_KEY not set, skipping analysis');
      return null;
    }

    // Extract the Twitter handle from the URL or raw input
    const handle = extractHandle(twitterUrl);
    if (!handle) {
      this.logger.warn(`Could not extract handle from "${twitterUrl}"`);
      return null;
    }

    // ---- 1. Fetch profile ----
    sse.sendLog('Checking social sources');
    const profile = await fetchTwitterProfile(handle);
    if (!profile) {
      this.logger.warn(`Could not fetch profile for @${handle}`);
      return null;
    }
    this.logger.log(
      `@${handle}: ${profile.followers.toLocaleString()} followers, ${profile.totalTweets.toLocaleString()} tweets`,
    );

    // ---- 2. Fetch tweets ----
    // Uses parallel date-range chunks via the search endpoint.
    // Falls back to sequential timeline pagination if search returns nothing
    // (shadow-banned accounts where from:handle search is empty).
    const allTweets = await fetchAllTweets(handle, profile);
    sse.sendLog(`Fetched ${allTweets.length} ${allTweets.length === 1 ? 'tweet' : 'tweets'}`);

    // ---- 3. Extract text from all tweets ----
    const tweetTexts = processTweets(allTweets);

    // If there's nothing to analyze (no tweets + no bio), skip LLM call
    if (tweetTexts.length === 0 && !profile.bio) {
      this.logger.log('No quality content found — skipping LLM analysis');
      return null;
    }

    // ---- 4. Send to LLM for claim extraction ----
    const userMessage = buildUserMessage(profile.bio, tweetTexts);

    const modelId = 'claude-sonnet-4-5-20250929';
    const modelName = 'Sonnet 4.5';
    sse.sendLog('Sending tweets for analysis');
    const llmResult = await extractClaimsWithModel(modelId, userMessage);
    sse.sendLog('Analysis response received');

    // ---- 5. Build cost breakdown ----
    // SocialData charges per ITEM returned: $0.0002 per tweet + $0.0002 for the profile.
    const socialDataCost = (1 + allTweets.length) * SOCIALDATA_COST_PER_ITEM;

    // LLM cost: input tokens * $3/1M + output tokens * $15/1M
    const llmCost = llmResult.inputTokens * SONNET_INPUT_RATE + llmResult.outputTokens * SONNET_OUTPUT_RATE;

    const cost: CostBreakdown = {
      socialData: socialDataCost,
      llm: llmCost,
      total: socialDataCost + llmCost,
    };

    this.logger.log(
      `Cost: $${cost.total.toFixed(4)} — SocialData $${socialDataCost.toFixed(4)}, ${modelName} $${llmCost.toFixed(4)}`,
    );

    // ---- 6. Return the full analysis result ----
    return {
      profile: { handle, bio: profile.bio, followers: profile.followers },
      claims: llmResult.claims,
      tweetsUsed: tweetTexts,
      cost,
    };
  }
}
