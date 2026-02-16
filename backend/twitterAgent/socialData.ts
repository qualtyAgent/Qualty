// ============================================
// socialData.ts — SocialData API fetching layer
// ============================================
// All communication with the SocialData.tools API lives here:
// profile fetching, tweet search (parallel date-range chunks),
// and sequential timeline fallback for shadow-banned accounts.
//
// SocialData is a paid API that provides X/Twitter data —
// user profiles, tweets, and search results. It charges per item returned.

// Config constants
import {
  SOCIALDATA_API,
  SOCIALDATA_KEY,
  FETCH_TIMEOUT,
  PARALLEL_CHUNKS,
  PAGES_PER_CHUNK,
  FALLBACK_MAX_PAGES,
} from './config';

// Local types
import { SocialDataUser, SocialDataTweet, SocialDataPage, FetchResult, LogFn } from './types';

// Retry wrapper for transient failures
import { withRetry } from './utils';

// ============================================
// fetchSocialData — Generic authenticated fetch with retry
// ============================================
// Makes an authenticated GET request to the SocialData API.
// Includes a timeout to prevent hanging on slow responses,
// and wraps the call in withRetry for transient failures.
//
// Usage:
//   const user = await fetchSocialData<SocialDataUser>("/twitter/user/uniswap");
async function fetchSocialData<T>(path: string): Promise<T> {
  return withRetry(async () => {
    // AbortController lets us cancel the fetch after FETCH_TIMEOUT milliseconds.
    // Without this, a hanging API call could block the entire pipeline.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT);

    try {
      const res = await fetch(`${SOCIALDATA_API}${path}`, {
        headers: {
          Authorization: `Bearer ${SOCIALDATA_KEY}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });

      // If the response is not OK (2xx), throw with the status code
      // so withRetry can decide whether to retry (5xx) or fail (4xx).
      if (!res.ok) {
        const err: any = new Error(`SocialData ${res.status}: ${path}`);
        err.status = res.status;
        throw err;
      }

      return res.json() as Promise<T>;
    } finally {
      // Always clear the timeout, even if the request failed,
      // to prevent the timer from firing after we've already moved on.
      clearTimeout(timeout);
    }
  }, `SocialData ${path}`);
}

// ============================================
// fetchProfile — Get user profile by Twitter handle
// ============================================
// Returns a simplified profile object with just the fields we need,
// or null if the profile can't be fetched (account doesn't exist, suspended, etc.)
export async function fetchProfile(
  handle: string,
): Promise<{ id: string; bio: string; followers: number; totalTweets: number; createdAt: string } | null> {
  try {
    const user = await fetchSocialData<SocialDataUser>(`/twitter/user/${encodeURIComponent(handle)}`);
    return {
      id: user.id_str || String(user.id),
      bio: user.description || '',
      followers: user.followers_count || 0,
      totalTweets: user.statuses_count || 0,
      createdAt: user.created_at || '',
    };
  } catch (err: any) {
    console.error(`[X] Profile fetch failed for @${handle}:`, err.message);
    return null;
  }
}

// ============================================
// fetchSearchChunk — Fetch tweets for one date range
// ============================================
// Fetches tweets matching "from:{handle}" within a specific date range.
// Paginates up to PAGES_PER_CHUNK pages using cursor pagination.
// Each page typically returns ~20 tweets.
async function fetchSearchChunk(handle: string, sinceDate: string, untilDate: string): Promise<SocialDataTweet[]> {
  const tweets: SocialDataTweet[] = [];
  let cursor: string | null = null;

  // Build the search query — "from:handle since:YYYY-MM-DD until:YYYY-MM-DD"
  const query = `from:${handle} since:${sinceDate} until:${untilDate}`;

  for (let page = 0; page < PAGES_PER_CHUNK; page++) {
    try {
      const params = new URLSearchParams({ query, type: 'Latest' });
      if (cursor) params.set('cursor', cursor);

      const data = await fetchSocialData<SocialDataPage>(`/twitter/search?${params.toString()}`);
      const pageTweets = data.tweets || [];

      // No tweets on this page = no more results in this date range
      if (pageTweets.length === 0) break;
      tweets.push(...pageTweets);

      // No next cursor = no more pages available
      if (!data.next_cursor) break;
      cursor = data.next_cursor;
    } catch (err: any) {
      console.error(`[X] Search chunk ${sinceDate}→${untilDate} page ${page} failed:`, err.message);
      break;
    }
  }

  return tweets;
}

// ============================================
// fetchTweetsParallel — Parallel date-range tweet fetching
// ============================================
// Splits the account's tweet history into PARALLEL_CHUNKS equal date ranges
// and fetches them simultaneously. This is much faster than sequential pagination
// because we're making 4 API calls at once instead of waiting for each page.
//
// Uses the account's creation date to size the search window — young accounts
// get tighter chunks so all parallel fetches return useful data.
// Deduplicates tweets that appear in overlapping date ranges.
async function fetchTweetsParallel(handle: string, createdAt: string, log: LogFn): Promise<SocialDataTweet[]> {
  const now = new Date();

  // Cap the lookback at 2 years — older tweets are rarely relevant
  const maxLookbackMs = 2 * 365 * 24 * 60 * 60 * 1000;
  const createdDate = new Date(createdAt);
  const accountAgeMs = createdDate.getTime() > 0 ? now.getTime() - createdDate.getTime() : maxLookbackMs;

  // Use the smaller of account age or 2-year cap
  const lookbackMs = Math.min(accountAgeMs, maxLookbackMs);
  const startTime = new Date(now.getTime() - lookbackMs);

  // Build a human-readable window string for logging
  const windowDays = Math.round(lookbackMs / (24 * 60 * 60 * 1000));
  const windowStr =
    lookbackMs >= maxLookbackMs ? '2yr cap' : windowDays >= 30 ? `${Math.round(windowDays / 30)}mo` : `${windowDays}d`;
  log(`Fetching tweets in ${PARALLEL_CHUNKS} parallel chunks (${windowStr} window)...`);

  // Split the time window into equal chunks
  const chunkMs = lookbackMs / PARALLEL_CHUNKS;
  const chunks: { since: string; until: string }[] = [];

  for (let i = 0; i < PARALLEL_CHUNKS; i++) {
    const chunkStart = new Date(startTime.getTime() + i * chunkMs);
    const chunkEnd = new Date(startTime.getTime() + (i + 1) * chunkMs);
    chunks.push({
      since: chunkStart.toISOString().split('T')[0],
      until: chunkEnd.toISOString().split('T')[0],
    });
  }

  chunks.forEach((c, i) => log(`  Chunk ${i + 1}: ${c.since} → ${c.until}`));

  // Fire all chunks in parallel — Promise.allSettled ensures one failure
  // doesn't cancel the others (unlike Promise.all which fails fast).
  const settled = await Promise.allSettled(chunks.map((c) => fetchSearchChunk(handle, c.since, c.until)));

  // Extract successful results, replace failures with empty arrays
  const results: SocialDataTweet[][] = settled.map((s) => (s.status === 'fulfilled' ? s.value : []));

  // Log results for each chunk
  settled.forEach((s, i) => {
    if (s.status === 'fulfilled') {
      log(`  Chunk ${i + 1}: ${s.value.length} tweets`);
    } else {
      log(`  Chunk ${i + 1}: failed — ${s.reason?.message || 'unknown error'}`);
    }
  });

  // Merge and deduplicate — tweets at chunk boundaries might appear in both chunks
  const merged = results.flat();
  const seen = new Set<string>();
  const allTweets: SocialDataTweet[] = [];
  for (const t of merged) {
    const id = t.id_str || String(t.id);
    if (!seen.has(id)) {
      seen.add(id);
      allTweets.push(t);
    }
  }

  const dupes = merged.length - allTweets.length;
  if (dupes > 0) log(`  Deduplicated: removed ${dupes} duplicate tweet${dupes === 1 ? '' : 's'}`);

  console.log(`[X] Parallel search fetched ${merged.length} tweets (${dupes} duplicates removed)`);
  return allTweets;
}

// ============================================
// fetchTweetsFallback — Sequential timeline pagination
// ============================================
// Fallback for accounts where the search API returns 0 results.
// This happens with shadow-banned accounts where "from:handle" search is empty,
// but the timeline API still works. Paginates sequentially up to FALLBACK_MAX_PAGES.
async function fetchTweetsFallback(userId: string): Promise<SocialDataTweet[]> {
  const allTweets: SocialDataTweet[] = [];
  let cursor: string | null = null;

  console.log(`[X] Falling back to sequential timeline fetch for user ${userId}`);

  for (let page = 0; page < FALLBACK_MAX_PAGES; page++) {
    try {
      // Build the timeline endpoint path — with cursor for subsequent pages
      const path: string = cursor
        ? `/twitter/user/${userId}/tweets?cursor=${encodeURIComponent(cursor)}`
        : `/twitter/user/${userId}/tweets`;

      const data = await fetchSocialData<SocialDataPage>(path);
      const tweets = data.tweets || [];

      if (tweets.length === 0) break;
      allTweets.push(...tweets);

      if (!data.next_cursor) break;
      cursor = data.next_cursor;
    } catch (err: any) {
      console.error(`[X] Fallback page ${page} failed for ${userId}:`, err.message);
      break;
    }
  }

  console.log(`[X] Fallback fetched ${allTweets.length} tweets across ${FALLBACK_MAX_PAGES} max pages`);
  return allTweets;
}

// ============================================
// fetchAllTweets — Orchestrate parallel fetch + timeline merge
// ============================================
// First tries the fast parallel date-range search. Then also fetches the
// timeline endpoint and merges both results together (deduped by tweet ID).
// This ensures we capture tweets that the search API misses — the search
// endpoint often returns fewer results than the timeline for newer accounts.
export async function fetchAllTweets(
  handle: string,
  userId: string,
  totalTweets: number,
  createdAt: string,
  log: LogFn,
): Promise<FetchResult> {
  // If the profile says the account has no tweets, skip fetching entirely
  if (totalTweets === 0) return { tweets: [] };

  // Run parallel search and timeline fetch at the same time.
  // The search endpoint uses date-range chunking for speed.
  // The timeline endpoint paginates sequentially but catches tweets
  // that search misses (common with newer or partially-indexed accounts).
  const [searchTweets, timelineTweets] = await Promise.all([
    fetchTweetsParallel(handle, createdAt, log),
    fetchTweetsFallback(userId),
  ]);

  log(`Search found ${searchTweets.length} tweets, timeline found ${timelineTweets.length} tweets`);

  // Merge both sources and deduplicate by tweet ID
  const seen = new Set<string>();
  const merged: SocialDataTweet[] = [];

  // Add timeline tweets first (they tend to be more complete),
  // then search tweets to fill in anything the timeline missed
  for (const t of [...timelineTweets, ...searchTweets]) {
    const id = t.id_str || String(t.id);
    if (!seen.has(id)) {
      seen.add(id);
      merged.push(t);
    }
  }

  const dupes = searchTweets.length + timelineTweets.length - merged.length;
  if (dupes > 0) log(`Deduped: ${dupes} duplicate tweet${dupes === 1 ? '' : 's'} removed after merge`);
  console.log(
    `[X] Merged: ${merged.length} unique tweets (search: ${searchTweets.length}, timeline: ${timelineTweets.length})`,
  );

  return { tweets: merged };
}
