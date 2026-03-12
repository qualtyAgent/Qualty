/**
 * Twitter agent NestJS service.
 *
 * Entry point for the claim extraction pipeline. Takes a Twitter URL,
 * fetches the account's profile and tweets via {@link SocialDataService},
 * sends them to the LLM via {@link AnthropicLlmService} for structured
 * claim extraction, and returns the full analysis result with cost breakdown.
 *
 * Pipeline:
 *   1. Extract handle from the Twitter URL
 *   2. Fetch profile from SocialData
 *   3. Fetch tweets (parallel chunks + timeline fallback)
 *   4. Deduplicate and extract text from tweets
 *   5. Send to LLM for structured claim extraction (Zod-validated)
 *   6. Calculate cost breakdown
 *   7. Return structured TwitterAnalysisResult
 */

import { Injectable, Logger } from '@nestjs/common';

import { CONFIG } from '../config';
import { LlmService } from '../llm';
import { normalizeLanes } from '../types/claim';
import { CostBreakdown } from '../types/cost';
import { TwitterAnalysisResult } from '../types/twitter';
import { SseContext } from '../utils/sse-context';
import { extractTwitterHandle } from '../utils/twitter';
import { buildUserMessage, CLAIM_EXTRACTION_SYSTEM_PROMPT } from './claim-extraction.prompt';
import { SocialDataService } from './social-data.service';
import { ClaimExtractionResponseSchema } from './types';
import { deduplicateTweets } from './utils';

@Injectable()
export class TwitterAgentService {
  private readonly logger = new Logger(TwitterAgentService.name);

  constructor(
    private readonly socialDataService: SocialDataService,
    private readonly llmService: LlmService,
  ) {}

  /**
   * Analyzes a token's X/Twitter account for utility claims.
   *
   * Returns `null` if:
   * - `SOCIALDATA_API_KEY` is not set (skips analysis entirely)
   * - Handle can't be extracted from the URL
   * - Profile fetch fails (account doesn't exist, suspended, etc.)
   * - No quality content found (no bio + no tweets passing filters)
   * - LLM call fails (timeout, API error)
   *
   * @param twitterUrl - Twitter/X URL or raw handle to analyze.
   */
  async analyze(twitterUrl: string): Promise<TwitterAnalysisResult | null> {
    // sse.sendLog() → user-facing messages in the frontend activity panel.
    // this.logger → server-only debugging info (follower counts, costs, etc.).
    const sse = SseContext.getInstance();

    const { twitter: twitterConfig } = CONFIG;

    // Check if the API key is configured — without it, we can't fetch any data
    if (!twitterConfig.socialDataApiKey) {
      this.logger.warn('SOCIALDATA_API_KEY not set, skipping analysis');
      return null;
    }

    // Extract the Twitter handle from the URL or raw input
    const handle = extractTwitterHandle(twitterUrl);
    if (!handle) {
      this.logger.warn(`Could not extract handle from "${twitterUrl}"`);
      return null;
    }

    // ---- 1. Fetch profile ----
    sse.sendLog('Checking social sources');
    const profile = await this.socialDataService.fetchProfile(handle);
    if (!profile) {
      this.logger.warn(`Could not fetch profile for @${handle}`);
      return null;
    }
    this.logger.log(
      `@${handle}: ${profile.followers.toLocaleString()} followers, ${profile.totalTweets.toLocaleString()} tweets`,
    );

    // ---- 2. Fetch tweets ----
    const allTweets = await this.socialDataService.fetchAllTweets(handle, profile);
    sse.sendLog(`Fetched ${allTweets.length} ${allTweets.length === 1 ? 'tweet' : 'tweets'}`);

    // ---- 3. Deduplicate and extract text ----
    const { texts: tweetTexts, droppedDuplicates } = deduplicateTweets(allTweets);
    sse.sendLog(`Analyzing ${tweetTexts.length} ${tweetTexts.length === 1 ? 'tweet' : 'tweets'}`);
    this.logger.log(
      `${allTweets.length} raw tweets → ${tweetTexts.length} unique texts sent to LLM ` +
        `(dropped ${droppedDuplicates} duplicate text entries)`,
    );

    // If there's nothing to analyze (no tweets + no bio), skip LLM call
    if (tweetTexts.length === 0 && !profile.bio) {
      this.logger.log('No quality content found — skipping LLM analysis');
      return null;
    }

    // ---- 4. Send to LLM for structured claim extraction ----
    const model = twitterConfig.claimExtractionModel;
    const userMessage = buildUserMessage(profile.bio, tweetTexts);
    sse.sendLog('Extracting claims...');

    const llmResult = await this.llmService.callStructured(
      ClaimExtractionResponseSchema,
      {
        model,
        maxTokens: 2048,
        temperature: twitterConfig.claimExtractionTemperature,
        system: CLAIM_EXTRACTION_SYSTEM_PROMPT,
        userMessage,
      },
      { timeout: twitterConfig.llmTimeoutMs },
    );

    if (!llmResult) {
      this.logger.warn('LLM claim extraction returned no result');
      return null;
    }

    sse.sendLog('Analysis complete');

    // ---- 5. Normalize LLM-provided lanes ----
    // Enforce invariants the LLM might miss (wallet-transact → wallet-connect, non-web → external-platform)
    const normalizedClaims = llmResult.data.claims.map((c) => ({ ...c, lanes: normalizeLanes(c.lanes, c.platform) }));

    // ---- 6. Build cost breakdown ----
    // SocialData charges per ITEM returned: $cost per tweet + $cost for the profile
    const socialDataCost = (1 + allTweets.length) * twitterConfig.socialDataCostPerItem;

    const cost: CostBreakdown = {
      socialData: socialDataCost,
      llm: llmResult.cost,
      total: socialDataCost + llmResult.cost,
    };

    this.logger.log(
      `Cost: $${cost.total.toFixed(4)} — SocialData $${socialDataCost.toFixed(4)}, LLM $${llmResult.cost.toFixed(4)}`,
    );

    // ---- 7. Return the full analysis result ----
    return {
      profile: { handle, bio: profile.bio, followers: profile.followers },
      claims: normalizedClaims,
      tweetsUsed: tweetTexts,
      cost,
    };
  }
}
