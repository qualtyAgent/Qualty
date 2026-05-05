import { SocialDataUnavailableError } from '../../src/twitter-agent/social-data.service';
import { TwitterAgentService } from '../../src/twitter-agent/twitter-agent.service';
import { createMockLlmService, createMockSocialDataService } from '../mocks/factories';

// ====================================================================
// Module mocks — must be declared before any import that triggers them.
//
// jest.mock() is hoisted to the top of the file by Jest's transformer,
// so it runs before the module's top-level code. This lets us replace
// CONFIG and SseContext before TwitterAgentService imports them.
// ====================================================================

// Mock the centralized config module. We need to control
// CONFIG.twitter.socialDataApiKey and other twitter config values.
jest.mock('../../src/config', () => ({
  CONFIG: {
    twitter: {
      socialDataApiKey: 'test-api-key',
      claimExtractionModel: 'claude-sonnet-4-5-20250929',
      claimExtractionTemperature: 0,
      socialDataCostPerItem: 0.0002,
      llmTimeoutMs: 30_000,
    },
  },
}));

// Mock SseContext — the service calls SseContext.getInstance().sendLog()
// to stream user-facing progress messages. In tests we just capture
// the calls without actually sending SSE events.
const mockSendLog = jest.fn();
jest.mock('../../src/utils/sse-context', () => ({
  SseContext: {
    getInstance: () => ({ sendLog: mockSendLog }),
  },
}));

// Re-import CONFIG after mocking so we can mutate it in individual tests
import { CONFIG } from '../../src/config';

describe('TwitterAgentService', () => {
  let service: TwitterAgentService;
  let socialDataService: ReturnType<typeof createMockSocialDataService>;
  let llmService: ReturnType<typeof createMockLlmService>;

  /** Builds the service with fresh mocks before each test. */
  beforeEach(() => {
    jest.clearAllMocks();

    // Restore the default API key (some tests clear it)
    (CONFIG.twitter as any).socialDataApiKey = 'test-api-key';

    socialDataService = createMockSocialDataService();
    llmService = createMockLlmService();

    // Construct directly with mocked dependencies — no NestJS testing module needed.
    // TwitterAgentService's constructor takes (SocialDataService, AnthropicLlmService).
    service = new TwitterAgentService(socialDataService as any, llmService as any);
  });

  // ── Helper data ─────────────────────────────────────────────────────

  /** A minimal SocialDataTwitterProfile for the happy path. */
  const fakeProfile = {
    id: '12345',
    bio: 'We build DeFi tools',
    followers: 5000,
    totalTweets: 100,
    createdAt: '2023-01-01T00:00:00Z',
  };

  /** Minimal tweets that pass deduplication (unique text, valid timestamps). */
  const fakeTweets = [
    {
      id: 1,
      id_str: '1',
      full_text: 'Staking is live!',
      tweet_created_at: '2025-06-01T00:00:00Z',
    },
    {
      id: 2,
      id_str: '2',
      full_text: 'Swap tokens instantly',
      tweet_created_at: '2025-06-02T00:00:00Z',
    },
  ];

  /** The structured output the LLM returns (Zod-validated claims). */
  const fakeLlmData = {
    claims: [
      { claim: 'Staking is live', passCondition: 'Pass if staking page shows APY', platform: 'web', lanes: ['ui'] },
      { claim: 'Token swap', passCondition: 'Pass if swap returns a quote', platform: 'web', lanes: ['ui'] },
    ],
  };

  /** Token usage returned alongside LLM data. */
  const fakeLlmUsage = {
    inputTokens: 500,
    outputTokens: 100,
    cachedInputTokens: 0,
  };

  /** Pre-computed LLM cost included in the result. */
  const fakeLlmCost = 0.0045;

  // ============================
  // Early return paths (null)
  // ============================

  describe('early returns (null)', () => {
    test('returns null when SOCIALDATA_API_KEY is not set', async () => {
      // Clear the API key to simulate it not being configured
      (CONFIG.twitter as any).socialDataApiKey = undefined;

      const result = await service.analyze('https://x.com/testtoken');

      expect(result).toBeNull();
      // Should not have called any external services
      expect(socialDataService.fetchProfile).not.toHaveBeenCalled();
    });

    test('returns null when handle extraction fails (bad URL)', async () => {
      // A URL that can't be parsed into a valid Twitter handle
      const result = await service.analyze('https://x.com/search');

      expect(result).toBeNull();
      expect(socialDataService.fetchProfile).not.toHaveBeenCalled();
    });

    test('returns null when handle extraction fails for nonsense input', async () => {
      const result = await service.analyze('not a url at all!!!');

      expect(result).toBeNull();
    });

    test('returns null when profile fetch returns null', async () => {
      socialDataService.fetchProfile.mockResolvedValue(null);

      const result = await service.analyze('https://x.com/testtoken');

      expect(result).toBeNull();
      expect(socialDataService.fetchProfile).toHaveBeenCalledWith('testtoken');
    });

    test('propagates SocialDataUnavailableError from profile fetch (does not swallow)', async () => {
      socialDataService.fetchProfile.mockRejectedValue(new SocialDataUnavailableError());

      await expect(service.analyze('https://x.com/testtoken')).rejects.toBeInstanceOf(SocialDataUnavailableError);
      // Tweet fetching and LLM should never run when profile fetch errors out
      expect(socialDataService.fetchAllTweets).not.toHaveBeenCalled();
      expect(llmService.callStructured).not.toHaveBeenCalled();
    });

    test('returns null when no content (no tweets + no bio)', async () => {
      // Profile with no bio
      socialDataService.fetchProfile.mockResolvedValue({ ...fakeProfile, bio: undefined });
      // No tweets returned
      socialDataService.fetchAllTweets.mockResolvedValue([]);

      const result = await service.analyze('https://x.com/testtoken');

      expect(result).toBeNull();
      // LLM should never be called when there's nothing to analyze
      expect(llmService.callStructured).not.toHaveBeenCalled();
    });

    test('returns null when LLM call returns null', async () => {
      socialDataService.fetchProfile.mockResolvedValue(fakeProfile);
      socialDataService.fetchAllTweets.mockResolvedValue(fakeTweets);
      llmService.callStructured.mockResolvedValue(null);

      const result = await service.analyze('https://x.com/testtoken');

      expect(result).toBeNull();
    });
  });

  // ============================
  // Happy path
  // ============================

  describe('happy path', () => {
    beforeEach(() => {
      // Wire up the standard success scenario
      socialDataService.fetchProfile.mockResolvedValue(fakeProfile);
      socialDataService.fetchAllTweets.mockResolvedValue(fakeTweets);
      llmService.callStructured.mockResolvedValue({ data: fakeLlmData, cost: fakeLlmCost, usage: fakeLlmUsage });
    });

    test('returns TwitterAnalysisResult with correct shape', async () => {
      const result = await service.analyze('https://x.com/testtoken');

      expect(result).not.toBeNull();

      // Profile should contain the handle, bio, and follower count
      expect(result!.profile).toEqual({
        handle: 'testtoken',
        bio: 'We build DeFi tools',
        followers: 5000,
      });

      // Claims should be the structured output from the LLM
      expect(result!.claims).toEqual(fakeLlmData.claims);

      // tweetsUsed should be the deduplicated tweet texts
      expect(result!.tweetsUsed).toHaveLength(2);
      expect(result!.tweetsUsed).toContain('Staking is live!');
      expect(result!.tweetsUsed).toContain('Swap tokens instantly');
    });

    test('computes cost breakdown correctly', async () => {
      const result = await service.analyze('https://x.com/testtoken');

      // SocialData cost: (1 profile + 2 tweets) * $0.0002 = $0.0006
      const expectedSocialDataCost = 3 * 0.0002;

      // LLM cost comes directly from the callStructured result (computed by the provider)
      expect(result!.cost).toEqual({
        socialData: expectedSocialDataCost,
        llm: fakeLlmCost,
        total: expectedSocialDataCost + fakeLlmCost,
      });
    });

    test('passes correct options to LLM callStructured', async () => {
      await service.analyze('https://x.com/testtoken');

      // Verify the LLM was called with the right schema and options
      const [, options, requestOptions] = llmService.callStructured.mock.calls[0];
      expect(options.model).toBe('claude-sonnet-4-5-20250929');
      expect(options.maxTokens).toBe(2048);
      expect(options.temperature).toBe(0);
      // The user message should contain the bio and tweet texts
      expect(options.userMessage).toContain('Bio: We build DeFi tools');
      expect(options.userMessage).toContain('Staking is live!');
      expect(options.userMessage).toContain('Swap tokens instantly');
      // Timeout from CONFIG.twitter.llmTimeoutMs
      expect(requestOptions).toEqual({ timeout: 30_000 });
    });

    test('sends SSE progress logs at each pipeline stage', async () => {
      await service.analyze('https://x.com/testtoken');

      // Verify that user-facing SSE logs were sent at key stages
      const logMessages = mockSendLog.mock.calls.map((call: string[]) => call[0]);
      expect(logMessages).toContain('Checking social sources');
      expect(logMessages).toContain('Extracting claims...');
      expect(logMessages).toContain('Analysis complete');
      // Should contain the tweet count log
      expect(logMessages.some((msg: string) => msg.includes('Fetched') && msg.includes('tweets'))).toBe(true);
    });
  });

  // ============================
  // Edge cases
  // ============================

  describe('edge cases', () => {
    test('proceeds with bio-only when no tweets are fetched', async () => {
      socialDataService.fetchProfile.mockResolvedValue(fakeProfile);
      // No tweets, but profile has a bio — should still call LLM
      socialDataService.fetchAllTweets.mockResolvedValue([]);
      llmService.callStructured.mockResolvedValue({ data: fakeLlmData, cost: fakeLlmCost, usage: fakeLlmUsage });

      const result = await service.analyze('https://x.com/testtoken');

      // Should have called the LLM (bio alone is enough content)
      expect(llmService.callStructured).toHaveBeenCalled();
      expect(result).not.toBeNull();
    });

    test('accepts raw handle input (without URL)', async () => {
      socialDataService.fetchProfile.mockResolvedValue(fakeProfile);
      socialDataService.fetchAllTweets.mockResolvedValue(fakeTweets);
      llmService.callStructured.mockResolvedValue({ data: fakeLlmData, cost: fakeLlmCost, usage: fakeLlmUsage });

      const result = await service.analyze('testtoken');

      expect(result).not.toBeNull();
      // Should have extracted "testtoken" as the handle
      expect(socialDataService.fetchProfile).toHaveBeenCalledWith('testtoken');
    });

    test('uses singular "tweet" in SSE logs when exactly 1 tweet', async () => {
      const singleTweet = [{ id: 1, id_str: '1', full_text: 'Only tweet', tweet_created_at: '2025-06-01T00:00:00Z' }];
      socialDataService.fetchProfile.mockResolvedValue(fakeProfile);
      socialDataService.fetchAllTweets.mockResolvedValue(singleTweet);
      llmService.callStructured.mockResolvedValue({ data: fakeLlmData, cost: fakeLlmCost, usage: fakeLlmUsage });

      await service.analyze('https://x.com/testtoken');

      const logMessages = mockSendLog.mock.calls.map((call: string[]) => call[0]);
      expect(logMessages).toContain('Fetched 1 tweet');
      expect(logMessages).toContain('Analyzing 1 tweet');
    });

    test('proceeds when tweets exist but bio is missing', async () => {
      // Tweets present, no bio → the !profile.bio side is true but
      // tweetTexts.length !== 0 so the && short-circuits to false → continues
      socialDataService.fetchProfile.mockResolvedValue({ ...fakeProfile, bio: undefined });
      socialDataService.fetchAllTweets.mockResolvedValue(fakeTweets);
      llmService.callStructured.mockResolvedValue({ data: fakeLlmData, cost: fakeLlmCost, usage: fakeLlmUsage });

      const result = await service.analyze('https://x.com/testtoken');

      expect(result).not.toBeNull();
      expect(llmService.callStructured).toHaveBeenCalled();
    });

    test('accepts @-prefixed handle input', async () => {
      socialDataService.fetchProfile.mockResolvedValue(fakeProfile);
      socialDataService.fetchAllTweets.mockResolvedValue(fakeTweets);
      llmService.callStructured.mockResolvedValue({ data: fakeLlmData, cost: fakeLlmCost, usage: fakeLlmUsage });

      const result = await service.analyze('@testtoken');

      expect(result).not.toBeNull();
      expect(socialDataService.fetchProfile).toHaveBeenCalledWith('testtoken');
    });
  });
});
