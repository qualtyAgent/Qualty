import { buildUserMessage } from '../../../src/services/twitter-agent/claim-extraction.prompt';
import { SocialDataTweet } from '../../../src/services/twitter-agent/types';
import { deduplicateTweets, extractHandle } from '../../../src/services/twitter-agent/utils';

// ====================================================================
// extractHandle()
// ====================================================================

describe('extractHandle()', () => {
  // ── URL formats ───────────────────────────────────────────────────

  test('extracts handle from https://x.com/handle', () => {
    expect(extractHandle('https://x.com/uniswap')).toBe('uniswap');
  });

  test('extracts handle from https://twitter.com/handle', () => {
    expect(extractHandle('https://twitter.com/uniswap')).toBe('uniswap');
  });

  test('strips @ from URL path', () => {
    expect(extractHandle('https://twitter.com/@dex')).toBe('dex');
  });

  test('handles http:// variant', () => {
    expect(extractHandle('http://x.com/uniswap')).toBe('uniswap');
  });

  test('handles www. prefix', () => {
    expect(extractHandle('https://www.x.com/uniswap')).toBe('uniswap');
  });

  test('handles URL without protocol', () => {
    expect(extractHandle('x.com/uniswap')).toBe('uniswap');
  });

  // ── Non-profile paths ─────────────────────────────────────────────

  test.each([
    'search',
    'settings',
    'home',
    'explore',
    'notifications',
    'messages',
    'compose',
    'hashtag',
    'i',
    'intent',
  ])('returns null for platform page: %s', (path) => {
    expect(extractHandle(`https://x.com/${path}`)).toBeNull();
  });

  test('non-profile path check is case-insensitive', () => {
    expect(extractHandle('https://x.com/Search')).toBeNull();
  });

  // ── Raw handles ───────────────────────────────────────────────────

  test('accepts @-prefixed handle', () => {
    expect(extractHandle('@uniswap')).toBe('uniswap');
  });

  test('accepts plain handle', () => {
    expect(extractHandle('uniswap')).toBe('uniswap');
  });

  test('accepts 1-character handle', () => {
    expect(extractHandle('x')).toBe('x');
  });

  test('accepts 15-character handle (max Twitter length)', () => {
    expect(extractHandle('a'.repeat(15))).toBe('a'.repeat(15));
  });

  test('accepts handle with underscores', () => {
    expect(extractHandle('test_handle_1')).toBe('test_handle_1');
  });

  // ── Invalid input ─────────────────────────────────────────────────

  test('returns null for handle exceeding 15 characters', () => {
    expect(extractHandle('a'.repeat(16))).toBeNull();
  });

  test('returns null for string with special characters', () => {
    expect(extractHandle('not a handle!')).toBeNull();
  });

  test('returns null for empty string', () => {
    expect(extractHandle('')).toBeNull();
  });

  test('returns null for whitespace-only string', () => {
    expect(extractHandle('   ')).toBeNull();
  });

  test('returns null for non-Twitter URL', () => {
    expect(extractHandle('https://github.com/user')).toBeNull();
  });
});

// ====================================================================
// deduplicateTweets()
//
// Takes raw tweets from SocialData and returns unique tweet texts
// sorted newest-first, with a count of duplicates removed.
// ====================================================================

describe('deduplicateTweets()', () => {
  /** Helper to build a minimal SocialDataTweet with overrides. */
  const makeTweet = (overrides: Partial<SocialDataTweet> = {}): SocialDataTweet => ({
    id: 1,
    id_str: '1',
    full_text: 'Hello world',
    tweet_created_at: '2025-06-01T12:00:00Z',
    ...overrides,
  });

  test('sorts tweets newest-first by tweet_created_at', () => {
    const tweets: SocialDataTweet[] = [
      makeTweet({ id: 1, id_str: '1', full_text: 'Old tweet', tweet_created_at: '2025-01-01T00:00:00Z' }),
      makeTweet({ id: 2, id_str: '2', full_text: 'New tweet', tweet_created_at: '2025-06-01T00:00:00Z' }),
      makeTweet({ id: 3, id_str: '3', full_text: 'Middle tweet', tweet_created_at: '2025-03-01T00:00:00Z' }),
    ];

    const { texts } = deduplicateTweets(tweets);

    // Newest tweet should come first
    expect(texts).toEqual(['New tweet', 'Middle tweet', 'Old tweet']);
  });

  test('deduplicates by normalized text (case-insensitive, whitespace-collapsed)', () => {
    const tweets: SocialDataTweet[] = [
      makeTweet({ id: 1, id_str: '1', full_text: 'Hello  World', tweet_created_at: '2025-06-02T00:00:00Z' }),
      makeTweet({ id: 2, id_str: '2', full_text: 'hello world', tweet_created_at: '2025-06-01T00:00:00Z' }),
    ];

    const { texts, droppedDuplicates } = deduplicateTweets(tweets);

    // Only the first (newest) occurrence should survive
    expect(texts).toEqual(['Hello  World']);
    expect(droppedDuplicates).toBe(1);
  });

  test('returns the count of dropped duplicates', () => {
    const tweets: SocialDataTweet[] = [
      makeTweet({ id: 1, id_str: '1', full_text: 'Same tweet', tweet_created_at: '2025-06-03T00:00:00Z' }),
      makeTweet({ id: 2, id_str: '2', full_text: 'Same tweet', tweet_created_at: '2025-06-02T00:00:00Z' }),
      makeTweet({ id: 3, id_str: '3', full_text: 'SAME TWEET', tweet_created_at: '2025-06-01T00:00:00Z' }),
    ];

    const { texts, droppedDuplicates } = deduplicateTweets(tweets);

    expect(texts).toHaveLength(1);
    expect(droppedDuplicates).toBe(2);
  });

  test('skips tweets with empty text after trimming', () => {
    const tweets: SocialDataTweet[] = [
      makeTweet({ id: 1, id_str: '1', full_text: '  ', tweet_created_at: '2025-06-01T00:00:00Z' }),
      makeTweet({ id: 2, id_str: '2', full_text: '', tweet_created_at: '2025-06-01T00:00:00Z' }),
      makeTweet({
        id: 3,
        id_str: '3',
        full_text: undefined,
        text: undefined,
        tweet_created_at: '2025-06-01T00:00:00Z',
      }),
      makeTweet({ id: 4, id_str: '4', full_text: 'Real tweet', tweet_created_at: '2025-06-01T00:00:00Z' }),
    ];

    const { texts } = deduplicateTweets(tweets);

    expect(texts).toEqual(['Real tweet']);
  });

  test('uses text field as fallback when full_text is absent', () => {
    const tweets: SocialDataTweet[] = [
      makeTweet({
        id: 1,
        id_str: '1',
        full_text: undefined,
        text: 'Fallback text',
        tweet_created_at: '2025-06-01T00:00:00Z',
      }),
    ];

    const { texts } = deduplicateTweets(tweets);

    expect(texts).toEqual(['Fallback text']);
  });

  test('returns empty array for empty input', () => {
    const { texts, droppedDuplicates } = deduplicateTweets([]);

    expect(texts).toEqual([]);
    expect(droppedDuplicates).toBe(0);
  });

  test('falls back to ID-based ordering when timestamps are equal', () => {
    const sameTime = '2025-06-01T12:00:00Z';
    const tweets: SocialDataTweet[] = [
      makeTweet({ id: 10, id_str: '10', full_text: 'Tweet A', tweet_created_at: sameTime }),
      makeTweet({ id: 20, id_str: '20', full_text: 'Tweet B', tweet_created_at: sameTime }),
    ];

    const { texts } = deduplicateTweets(tweets);

    // Higher ID first (descending) as a fallback tiebreaker
    expect(texts).toEqual(['Tweet B', 'Tweet A']);
  });

  test('handles tweets with missing timestamps (prefer ones with timestamps)', () => {
    const tweets: SocialDataTweet[] = [
      makeTweet({ id: 1, id_str: '1', full_text: 'No timestamp', tweet_created_at: '' }),
      makeTweet({ id: 2, id_str: '2', full_text: 'Has timestamp', tweet_created_at: '2025-06-01T00:00:00Z' }),
    ];

    const { texts } = deduplicateTweets(tweets);

    // Tweet with a valid timestamp should come first
    expect(texts[0]).toBe('Has timestamp');
    expect(texts[1]).toBe('No timestamp');
  });

  test('sorts by ID (string descending) when neither tweet has a valid timestamp', () => {
    // 3 elements forces .sort() to compare in both directions of the ternary
    // (aId < bId → 1, aId > bId → -1), covering both branches on line 46.
    const tweets: SocialDataTweet[] = [
      makeTweet({ id: 100, id_str: '100', full_text: 'Small', tweet_created_at: '' }),
      makeTweet({ id: 300, id_str: '300', full_text: 'Big', tweet_created_at: '' }),
      makeTweet({ id: 200, id_str: '200', full_text: 'Mid', tweet_created_at: '' }),
    ];

    const { texts } = deduplicateTweets(tweets);

    // String descending: '300' > '200' > '100'
    expect(texts).toEqual(['Big', 'Mid', 'Small']);
  });

  test('returns 0 when two tweets have equal timestamps and equal IDs', () => {
    // Edge case: identical timestamps + identical IDs → sort returns 0
    const tweets: SocialDataTweet[] = [
      makeTweet({ id: 1, id_str: '1', full_text: 'Tweet A', tweet_created_at: '2025-06-01T00:00:00Z' }),
      makeTweet({ id: 1, id_str: '1', full_text: 'Tweet B', tweet_created_at: '2025-06-01T00:00:00Z' }),
    ];

    const { texts } = deduplicateTweets(tweets);

    // Both have unique text so both survive dedup, order is stable (A before B)
    expect(texts).toHaveLength(2);
  });

  test('falls back to String(id) when id_str is empty', () => {
    // Tests the || fallback in: (a.id_str || String(a.id || '')).toString()
    const tweets: SocialDataTweet[] = [
      makeTweet({ id: 100, id_str: '', full_text: 'No id_str', tweet_created_at: '' }),
      makeTweet({ id: 200, id_str: '', full_text: 'Also no id_str', tweet_created_at: '' }),
    ];

    const { texts } = deduplicateTweets(tweets);

    // Should still sort by numeric ID converted to string: '200' > '100'
    expect(texts).toEqual(['Also no id_str', 'No id_str']);
  });

  test('tweet with timestamp sorted before tweet without when a has time and b does not', () => {
    // Explicitly test: a has timestamp, b does not → a comes first
    const tweets: SocialDataTweet[] = [
      makeTweet({ id: 2, id_str: '2', full_text: 'Has time', tweet_created_at: '2025-06-01T00:00:00Z' }),
      makeTweet({ id: 1, id_str: '1', full_text: 'No time', tweet_created_at: '' }),
    ];

    const { texts } = deduplicateTweets(tweets);

    expect(texts[0]).toBe('Has time');
    expect(texts[1]).toBe('No time');
  });
});

// ====================================================================
// buildUserMessage()
//
// Formats bio + tweet texts into a single user message string
// for the LLM claim extraction prompt.
// ====================================================================

describe('buildUserMessage()', () => {
  test('includes bio and numbered tweets when both are present', () => {
    const result = buildUserMessage('DeFi protocol', ['We offer staking', 'Swap live now']);

    // Bio line first, then numbered tweets
    expect(result).toContain('Bio: DeFi protocol');
    expect(result).toContain('Tweet 1: We offer staking');
    expect(result).toContain('Tweet 2: Swap live now');
    // The bio and tweets block should be separated by a blank line
    expect(result).toContain('Bio: DeFi protocol\n\nRecent tweets:');
  });

  test('skips bio line when bio is undefined', () => {
    const result = buildUserMessage(undefined, ['Only tweet here']);

    // Should NOT contain "Bio:" at all
    expect(result).not.toContain('Bio:');
    // Should start directly with the tweets block
    expect(result).toContain('Recent tweets:\nTweet 1: Only tweet here');
  });

  test('numbers tweets sequentially starting from 1', () => {
    const tweets = ['First', 'Second', 'Third'];
    const result = buildUserMessage(undefined, tweets);

    expect(result).toContain('Tweet 1: First');
    expect(result).toContain('Tweet 2: Second');
    expect(result).toContain('Tweet 3: Third');
  });

  test('handles empty tweets array (bio only)', () => {
    const result = buildUserMessage('Just a bio', []);

    expect(result).toBe('Bio: Just a bio');
    expect(result).not.toContain('Recent tweets:');
  });

  test('returns empty string when both bio and tweets are absent', () => {
    const result = buildUserMessage(undefined, []);

    expect(result).toBe('');
  });

  test('separates individual tweets with blank lines for readability', () => {
    const result = buildUserMessage(undefined, ['Tweet A', 'Tweet B']);

    // Tweets should be joined with double newline (\n\n)
    expect(result).toContain('Tweet 1: Tweet A\n\nTweet 2: Tweet B');
  });
});
