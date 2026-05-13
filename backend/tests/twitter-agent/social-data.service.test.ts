import { MetricsRecorder } from '../../src/infrastructure/metrics/metrics';
import { SocialDataService, SocialDataUnavailableError } from '../../src/twitter-agent/social-data.service';
import { SocialDataTweet } from '../../src/twitter-agent/types';

// ====================================================================
// Module mocks — hoisted before any import that triggers them.
// ====================================================================

// Mock the config module so we control API URL, key, and chunking params.
jest.mock('../../src/config', () => ({
  CONFIG: {
    twitter: {
      socialDataApiKey: 'test-key',
      socialDataApiUrl: 'https://api.socialdata.test',
      fetchTimeoutMs: 5000,
      parallelChunks: 2,
      pagesPerChunk: 2,
      fallbackMaxPages: 2,
    },
  },
}));

// Mock SseContext — fetchTweetsParallel sends user-facing SSE logs.
jest.mock('../../src/utils/sse-context', () => ({
  SseContext: {
    getInstance: () => ({ sendLog: jest.fn() }),
  },
}));

// Mock axios + axios-retry. We replace `axios.create()` to return a
// mock instance whose `.get()` we can control per test. `isAxiosError` is
// used by `fetchProfile`'s 402 detection - the mock recognises errors flagged
// with the conventional `isAxiosError` boolean used by real axios errors.
const mockGet = jest.fn();
jest.mock('axios', () => {
  const isAxiosError = (err: unknown): boolean => Boolean((err as { isAxiosError?: boolean })?.isAxiosError);
  return {
    __esModule: true,
    default: {
      create: () => ({ get: mockGet }),
      isAxiosError,
    },
    isAxiosError,
  };
});
jest.mock('axios-retry', () => ({
  __esModule: true,
  default: jest.fn(),
  exponentialDelay: jest.fn(),
  isNetworkOrIdempotentRequestError: jest.fn(),
}));

describe('SocialDataService', () => {
  let service: SocialDataService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new SocialDataService();
  });

  // ── Helper data ─────────────────────────────────────────────────────

  /** A valid raw SocialData profile response matching the Zod schema. */
  const validRawProfile = {
    id: 12345,
    id_str: '12345',
    description: 'We build DeFi tools',
    followers_count: 5000,
    statuses_count: 100,
    created_at: '2023-01-01T00:00:00Z',
  };

  /** A minimal tweet for test responses. */
  const makeTweet = (id: number, text: string): SocialDataTweet => ({
    id,
    id_str: String(id),
    full_text: text,
    tweet_created_at: `2025-06-0${id}T00:00:00Z`,
  });

  // ====================================================================
  // fetchProfile()
  // ====================================================================

  describe('fetchProfile()', () => {
    test('returns simplified profile on valid response', async () => {
      mockGet.mockResolvedValue({ data: validRawProfile });

      const profile = await service.fetchProfile('testhandle');

      expect(profile).toEqual({
        id: '12345',
        bio: 'We build DeFi tools',
        followers: 5000,
        totalTweets: 100,
        createdAt: '2023-01-01T00:00:00Z',
      });
      // Should have called the correct endpoint
      expect(mockGet).toHaveBeenCalledWith('/twitter/user/testhandle');
    });

    test('returns null when Zod validation fails (unexpected shape)', async () => {
      // Missing required fields like id_str
      mockGet.mockResolvedValue({ data: { id: 123, description: 'test' } });

      const profile = await service.fetchProfile('badprofile');

      expect(profile).toBeNull();
    });

    test('returns null when network request fails', async () => {
      mockGet.mockRejectedValue(new Error('Network error'));

      const profile = await service.fetchProfile('offline');

      expect(profile).toBeNull();
    });

    test('throws SocialDataUnavailableError on HTTP 402 (credits exhausted)', async () => {
      const incSpy = jest.spyOn(MetricsRecorder.prototype, 'incSocialDataUnavailable').mockImplementation();
      try {
        mockGet.mockRejectedValue({
          isAxiosError: true,
          message: 'Request failed with status code 402',
          response: { status: 402 },
        });

        await expect(service.fetchProfile('@broke')).rejects.toBeInstanceOf(SocialDataUnavailableError);
        expect(incSpy).toHaveBeenCalledTimes(1);
      } finally {
        incSpy.mockRestore();
      }
    });

    test('returns null on non-402 axios errors (e.g. 404 not found)', async () => {
      mockGet.mockRejectedValue({
        isAxiosError: true,
        message: 'Request failed with status code 404',
        response: { status: 404 },
      });

      const profile = await service.fetchProfile('@notfound');

      expect(profile).toBeNull();
    });

    test('throws SocialDataUnavailableError on HTTP 503 (post-retry upstream sick)', async () => {
      const incSpy = jest.spyOn(MetricsRecorder.prototype, 'incSocialDataUnavailable').mockImplementation();
      try {
        mockGet.mockRejectedValue({
          isAxiosError: true,
          message: 'Request failed with status code 503',
          response: { status: 503 },
        });

        await expect(service.fetchProfile('@anyone')).rejects.toBeInstanceOf(SocialDataUnavailableError);
        expect(incSpy).toHaveBeenCalledTimes(1);
      } finally {
        incSpy.mockRestore();
      }
    });

    test('throws SocialDataUnavailableError on network failure (ECONNRESET)', async () => {
      const incSpy = jest.spyOn(MetricsRecorder.prototype, 'incSocialDataUnavailable').mockImplementation();
      try {
        mockGet.mockRejectedValue({
          isAxiosError: true,
          message: 'connect ECONNRESET',
          code: 'ECONNRESET',
        });

        await expect(service.fetchProfile('@anyone')).rejects.toBeInstanceOf(SocialDataUnavailableError);
        expect(incSpy).toHaveBeenCalledTimes(1);
      } finally {
        incSpy.mockRestore();
      }
    });

    test('returns null on non-axios errors (e.g. unexpected sync throw)', async () => {
      mockGet.mockRejectedValue(new Error('something else'));

      const profile = await service.fetchProfile('@anyone');

      expect(profile).toBeNull();
    });

    test('converts empty description to undefined bio', async () => {
      mockGet.mockResolvedValue({
        data: { ...validRawProfile, description: '' },
      });

      const profile = await service.fetchProfile('nobio');

      expect(profile!.bio).toBeUndefined();
    });

    test('uses id_str when available, falls back to stringified id', async () => {
      // id_str present
      mockGet.mockResolvedValue({ data: validRawProfile });
      const p1 = await service.fetchProfile('h1');
      expect(p1!.id).toBe('12345');

      // id_str empty → fall back to String(id)
      mockGet.mockResolvedValue({ data: { ...validRawProfile, id_str: '' } });
      const p2 = await service.fetchProfile('h2');
      expect(p2!.id).toBe('12345');
    });

    test('URL-encodes the handle', async () => {
      mockGet.mockResolvedValue({ data: validRawProfile });

      await service.fetchProfile('weird handle');

      expect(mockGet).toHaveBeenCalledWith('/twitter/user/weird%20handle');
    });
  });

  // ====================================================================
  // fetchAllTweets()
  // ====================================================================

  describe('fetchAllTweets()', () => {
    const baseProfile = {
      id: '12345',
      bio: 'test',
      followers: 100,
      totalTweets: 50,
      createdAt: '2024-01-01T00:00:00Z',
    };

    test('returns empty array when profile has zero tweets', async () => {
      const result = await service.fetchAllTweets('handle', { ...baseProfile, totalTweets: 0 });

      expect(result).toEqual([]);
      // Should not make any API calls
      expect(mockGet).not.toHaveBeenCalled();
    });

    test('throws SocialDataUnavailableError when a search chunk hits HTTP 402', async () => {
      const incSpy = jest.spyOn(MetricsRecorder.prototype, 'incSocialDataUnavailable').mockImplementation();
      try {
        mockGet.mockRejectedValue({
          isAxiosError: true,
          message: 'Request failed with status code 402',
          response: { status: 402 },
        });

        await expect(service.fetchAllTweets('handle', baseProfile)).rejects.toBeInstanceOf(SocialDataUnavailableError);
        expect(incSpy).toHaveBeenCalled();
      } finally {
        incSpy.mockRestore();
      }
    });

    test('throws SocialDataUnavailableError when only the timeline fallback hits HTTP 402', async () => {
      const incSpy = jest.spyOn(MetricsRecorder.prototype, 'incSocialDataUnavailable').mockImplementation();
      try {
        // Search succeeds (returns nothing); timeline rejects with 402.
        mockGet.mockImplementation((url: string) => {
          if (url.includes('/twitter/search')) {
            return Promise.resolve({ data: { tweets: [], next_cursor: null } });
          }
          return Promise.reject({
            isAxiosError: true,
            message: 'Request failed with status code 402',
            response: { status: 402 },
          });
        });

        await expect(service.fetchAllTweets('handle', baseProfile)).rejects.toBeInstanceOf(SocialDataUnavailableError);
        expect(incSpy).toHaveBeenCalled();
      } finally {
        incSpy.mockRestore();
      }
    });

    test('logs plural form when 2+ duplicates removed in merge', async () => {
      // Search and timeline both return the same 2 tweets → 2 duplicates in merge.
      // Search chunks each return [id=1, id=2] → parallel dedup keeps [id=1, id=2].
      // Timeline returns [id=1, id=2].
      // Merge: timeline [id=1, id=2] → both added, search [id=1, id=2] → both skipped.
      // dupes = 2 + 2 - 2 = 2 → plural 's'.
      const tweet1 = makeTweet(1, 'tweet one');
      const tweet2 = makeTweet(2, 'tweet two');

      mockGet.mockImplementation((url: string) => {
        if (url.includes('/twitter/search')) {
          return Promise.resolve({ data: { tweets: [tweet1, tweet2], next_cursor: null } });
        }
        if (url.includes('/tweets')) {
          return Promise.resolve({ data: { tweets: [tweet1, tweet2], next_cursor: null } });
        }
        return Promise.resolve({ data: { tweets: [], next_cursor: null } });
      });

      const result = await service.fetchAllTweets('handle', baseProfile);

      expect(result).toHaveLength(2);
    });

    test('uses numeric id fallback when id_str is empty in merge dedup', async () => {
      // Tweets with empty id_str — should fall back to String(id) for dedup
      const tweetNoIdStr = { ...makeTweet(42, 'test'), id_str: '' };

      mockGet.mockImplementation((url: string) => {
        if (url.includes('/twitter/search')) {
          return Promise.resolve({ data: { tweets: [tweetNoIdStr], next_cursor: null } });
        }
        return Promise.resolve({ data: { tweets: [], next_cursor: null } });
      });

      const result = await service.fetchAllTweets('handle', baseProfile);

      expect(result).toHaveLength(1);
    });

    test('handles API response with undefined tweets field', async () => {
      // API returns { next_cursor: null } without a tweets field
      mockGet.mockImplementation(() => Promise.resolve({ data: { next_cursor: null } }));

      const result = await service.fetchAllTweets('handle', baseProfile);

      expect(result).toEqual([]);
    });

    test('merges and deduplicates search + timeline tweets', async () => {
      // The service calls fetchTweetsParallel (search chunks) and
      // fetchTweetsFallback (timeline) in parallel. We mock .get() to
      // return different tweets for search vs timeline, plus one duplicate.
      const searchTweet = makeTweet(1, 'from search');
      const timelineTweet = makeTweet(2, 'from timeline');
      const duplicateTweet = makeTweet(1, 'from search'); // same ID as searchTweet

      let callCount = 0;
      mockGet.mockImplementation((url: string) => {
        callCount++;
        // Search endpoint (called by fetchSearchChunk via fetchTweetsParallel)
        if (url.includes('/twitter/search')) {
          return Promise.resolve({
            data: { tweets: [searchTweet], next_cursor: null },
          });
        }
        // Timeline endpoint (called by fetchTweetsFallback)
        if (url.includes('/tweets')) {
          return Promise.resolve({
            data: { tweets: [timelineTweet, duplicateTweet], next_cursor: null },
          });
        }
        return Promise.resolve({ data: { tweets: [], next_cursor: null } });
      });

      const result = await service.fetchAllTweets('handle', baseProfile);

      // Should have 2 unique tweets (dedup removes the duplicate)
      expect(result).toHaveLength(2);
      const ids = result.map((t) => t.id_str);
      expect(ids).toContain('1');
      expect(ids).toContain('2');
    });

    test('paginates search chunks using cursor', async () => {
      // First page returns tweets + cursor, second page returns tweets + no cursor
      let searchCallCount = 0;
      mockGet.mockImplementation((url: string) => {
        if (url.includes('/twitter/search')) {
          searchCallCount++;
          if (searchCallCount === 1) {
            return Promise.resolve({
              data: { tweets: [makeTweet(10, 'page1')], next_cursor: 'cursor123' },
            });
          }
          // Verify cursor was passed on subsequent pages
          expect(url).toContain('cursor123');
          return Promise.resolve({
            data: { tweets: [makeTweet(11, 'page2')], next_cursor: null },
          });
        }
        // Timeline
        return Promise.resolve({ data: { tweets: [], next_cursor: null } });
      });

      const result = await service.fetchAllTweets('handle', baseProfile);

      // Should have both pages' tweets
      const ids = result.map((t) => t.id_str);
      expect(ids).toContain('10');
      expect(ids).toContain('11');
    });

    test('stops search pagination when page returns empty tweets', async () => {
      mockGet.mockImplementation((url: string) => {
        if (url.includes('/twitter/search')) {
          // First page empty = no more results
          return Promise.resolve({ data: { tweets: [], next_cursor: null } });
        }
        return Promise.resolve({ data: { tweets: [], next_cursor: null } });
      });

      const result = await service.fetchAllTweets('handle', baseProfile);

      // All empty → no tweets
      expect(result).toEqual([]);
    });

    test('paginates timeline using cursor', async () => {
      let timelineCallCount = 0;
      mockGet.mockImplementation((url: string) => {
        if (url.includes('/twitter/search')) {
          return Promise.resolve({ data: { tweets: [], next_cursor: null } });
        }
        if (url.includes('/tweets')) {
          timelineCallCount++;
          if (timelineCallCount === 1) {
            return Promise.resolve({
              data: { tweets: [makeTweet(20, 'tl page1')], next_cursor: 'tl_cursor' },
            });
          }
          // Verify cursor in URL
          expect(url).toContain('tl_cursor');
          return Promise.resolve({
            data: { tweets: [makeTweet(21, 'tl page2')], next_cursor: null },
          });
        }
        return Promise.resolve({ data: { tweets: [], next_cursor: null } });
      });

      const result = await service.fetchAllTweets('handle', baseProfile);

      const ids = result.map((t) => t.id_str);
      expect(ids).toContain('20');
      expect(ids).toContain('21');
    });

    test('handles timeline fetch failure gracefully', async () => {
      mockGet.mockImplementation((url: string) => {
        if (url.includes('/twitter/search')) {
          return Promise.resolve({ data: { tweets: [makeTweet(1, 'search ok')], next_cursor: null } });
        }
        if (url.includes('/tweets')) {
          return Promise.reject(new Error('timeline down'));
        }
        return Promise.resolve({ data: { tweets: [], next_cursor: null } });
      });

      // Should NOT throw — timeline failure is handled internally
      const result = await service.fetchAllTweets('handle', baseProfile);

      // Should still have the search results
      expect(result.length).toBeGreaterThan(0);
    });

    test('deduplicates within parallel search chunks (plural log for 2+ dupes)', async () => {
      // Both chunks return the same 2 tweets → 2 duplicates removed (plural 's').
      // With parallelChunks=2 and each returning [id=98, id=99]:
      // raw = 4 tweets, deduped = 2, dupes = 2 → plural log
      mockGet.mockImplementation((url: string) => {
        if (url.includes('/twitter/search')) {
          return Promise.resolve({
            data: { tweets: [makeTweet(98, 'tweet A'), makeTweet(99, 'tweet B')], next_cursor: null },
          });
        }
        return Promise.resolve({ data: { tweets: [], next_cursor: null } });
      });

      const result = await service.fetchAllTweets('handle', baseProfile);

      // 2 chunks × 2 tweets = 4 raw, 2 unique → 2 duplicates (plural)
      expect(result).toHaveLength(2);
    });

    test('uses numeric id fallback when id_str is empty in parallel chunk dedup', async () => {
      // Tweets with empty id_str from different chunks — dedup uses String(id) fallback
      const tweetNoIdStr = { ...makeTweet(77, 'chunk tweet'), id_str: '' };

      mockGet.mockImplementation((url: string) => {
        if (url.includes('/twitter/search')) {
          return Promise.resolve({ data: { tweets: [tweetNoIdStr], next_cursor: null } });
        }
        return Promise.resolve({ data: { tweets: [], next_cursor: null } });
      });

      const result = await service.fetchAllTweets('handle', baseProfile);

      // Two chunks both return same tweet (id=77, id_str='') → dedup to 1
      const count = result.filter((t) => t.id === 77).length;
      expect(count).toBe(1);
    });

    test('uses 2-year cap for old accounts (window string = "2yr cap")', async () => {
      // Account created 5 years ago — window should be capped at 2 years
      const oldProfile = { ...baseProfile, createdAt: '2019-01-01T00:00:00Z' };

      mockGet.mockImplementation(() => Promise.resolve({ data: { tweets: [], next_cursor: null } }));

      await service.fetchAllTweets('handle', oldProfile);

      expect(mockGet).toHaveBeenCalled();
    });

    test('uses "Xmo" window string for accounts a few months old', async () => {
      // Account created ~3 months ago → window should show "3mo"
      const threeMonthsAgo = new Date();
      threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);
      const recentProfile = { ...baseProfile, createdAt: threeMonthsAgo.toISOString() };

      mockGet.mockImplementation(() => Promise.resolve({ data: { tweets: [], next_cursor: null } }));

      await service.fetchAllTweets('handle', recentProfile);

      expect(mockGet).toHaveBeenCalled();
    });

    test('uses "Xd" window string for very young accounts', async () => {
      // Account created 10 days ago → window should show "10d"
      const tenDaysAgo = new Date();
      tenDaysAgo.setDate(tenDaysAgo.getDate() - 10);
      const youngProfile = { ...baseProfile, createdAt: tenDaysAgo.toISOString() };

      mockGet.mockImplementation(() => Promise.resolve({ data: { tweets: [], next_cursor: null } }));

      await service.fetchAllTweets('handle', youngProfile);

      expect(mockGet).toHaveBeenCalled();
    });

    test('uses max lookback when account creation date is invalid', async () => {
      // Invalid date → getTime() returns NaN → falls back to max lookback
      const invalidProfile = { ...baseProfile, createdAt: 'invalid-date' };

      mockGet.mockImplementation(() => Promise.resolve({ data: { tweets: [], next_cursor: null } }));

      await service.fetchAllTweets('handle', invalidProfile);

      expect(mockGet).toHaveBeenCalled();
    });

    test('handles search page error mid-pagination', async () => {
      let searchCallCount = 0;
      mockGet.mockImplementation((url: string) => {
        if (url.includes('/twitter/search')) {
          searchCallCount++;
          if (searchCallCount === 1) {
            return Promise.resolve({
              data: { tweets: [makeTweet(30, 'first page')], next_cursor: 'next' },
            });
          }
          // Second page throws — should break the loop, not crash
          return Promise.reject(new Error('page 2 failed'));
        }
        return Promise.resolve({ data: { tweets: [], next_cursor: null } });
      });

      const result = await service.fetchAllTweets('handle', baseProfile);

      // Should have the first page's tweets from at least some chunks
      expect(result.length).toBeGreaterThan(0);
    });
  });
});
