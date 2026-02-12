import Anthropic from "@anthropic-ai/sdk";
import { TwitterAnalysis, ExtractedClaim, CostBreakdown } from "./types";

// ============================
// SocialData API response types
// ============================
// These interfaces match the subset of fields we use from SocialData's
// Twitter API responses. SocialData returns many more fields, but we
// only type the ones we access — keeping the types honest and minimal.

// User profile from GET /twitter/user/:handle
interface SocialDataUser {
  id: number;
  id_str: string;
  description: string;
  followers_count: number;
  statuses_count: number;
  created_at: string; // e.g. "Mon Jan 01 00:00:00 +0000 2024"
}

// Single tweet from search or timeline endpoints
interface SocialDataTweet {
  id: number;
  id_str: string;
  full_text?: string;
  text?: string;
  tweet_created_at: string;
  retweeted_status?: object; // Only checked for truthiness (is this a RT?)
  is_quote_status?: boolean;
}

// Paginated response from GET /twitter/search and GET /twitter/user/:id/tweets
interface SocialDataPage {
  tweets: SocialDataTweet[];
  next_cursor?: string;
}

// Raw claim shape from the LLM before validation.
// The LLM may return malformed objects, so every field is optional —
// we validate required fields in extractClaimsWithModel before converting
// to the stricter ExtractedClaim type.
interface RawClaim {
  claim?: string;
  mentions?: number;
  verify?: string;
  details?: unknown[];
}

// ============================
// Pricing constants (per-unit rates from each API provider)
// ============================

// SocialData charges $0.0002 per ITEM returned (per tweet, per profile),
// NOT per API call. A page of 20 tweets costs 20 × $0.0002 = $0.004.
const SOCIALDATA_COST_PER_ITEM = 0.0002;

// Anthropic pricing per token (as of 2025):
// Sonnet 4.5: $3/1M input, $15/1M output
const SONNET_INPUT_RATE = 3 / 1_000_000;
const SONNET_OUTPUT_RATE = 15 / 1_000_000;

const SOCIALDATA_API = "https://api.socialdata.tools";
const SOCIALDATA_KEY = process.env.SOCIALDATA_API_KEY || "";
const anthropic = new Anthropic();

// After filtering RTs/quotes and scoring, we send the top N tweets to the LLM.
// 50 high-quality tweets gives the LLM broad context (~5000 input tokens)
// while adding less than a penny in extra Sonnet cost per check.
const TWEETS_TO_LLM = 50;

// Minimum character length for a tweet to be considered "substantive."
// Short tweets (< 80 chars) are almost always engagement farming:
// "gm", "lfg", "we're so back", price reactions, emoji spam.
const MIN_TWEET_LENGTH = 80;

// Timeout for SocialData API calls (10 seconds).
// Prevents a hung request from blocking the entire check.
// Most SocialData calls return in 1-3s; 10s is a generous upper bound.
const FETCH_TIMEOUT = 10_000;

// Timeout for Claude Sonnet claim extraction (30 seconds).
// Sonnet processes ~50 tweets in 3-8s typically; 30s handles outliers.
const LLM_TIMEOUT = 30_000;

// Retry configuration for transient failures (network errors, 5xx responses).
// 3 attempts with exponential backoff: 0ms, 500ms, 1000ms between retries.
const MAX_RETRIES = 3;
const RETRY_BASE_DELAY = 500;

// Retryable HTTP status codes — server errors that may resolve on retry.
// 4xx errors (auth, not found, bad request) are NOT retried since they won't self-resolve.
const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503, 504]);

// Generic retry wrapper with exponential backoff.
// Only retries on transient errors (network failures, 5xx, 429 rate limits).
// Non-retryable errors (4xx auth/validation) are thrown immediately.
async function withRetry<T>(fn: () => Promise<T>, label: string): Promise<T> {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastError = err;

      // Don't retry non-transient errors — only retry status codes in our retryable set.
      // Network errors (no status) are always retried; 4xx auth/validation errors are not.
      const status = err.status ?? err.statusCode;
      if (typeof status === "number" && !RETRYABLE_STATUS_CODES.has(status)) {
        throw err;
      }

      // Don't retry on last attempt
      if (attempt === MAX_RETRIES - 1) break;

      const delay = RETRY_BASE_DELAY * Math.pow(2, attempt);
      console.log(`[X] ${label} attempt ${attempt + 1} failed: ${err.message} — retrying in ${delay}ms`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  throw lastError!;
}

// Known Twitter path prefixes that are NOT user handles.
// If the regex extracts one of these, the URL is a system page, not a profile.
const NON_HANDLE_PATHS = new Set(["i", "intent", "search", "home", "explore", "notifications", "messages", "settings", "hashtag", "compose"]);

function extractHandle(twitterUrl: string): string | null {
  // Match twitter.com or x.com URLs, with optional www. prefix and protocol
  const match = twitterUrl.match(/(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/(@?[\w]+)/i);
  if (match) {
    const handle = match[1].replace(/^@/, "");
    if (NON_HANDLE_PATHS.has(handle.toLowerCase())) return null;
    return handle;
  }

  const clean = twitterUrl.trim().replace(/^@/, "");
  if (/^[\w]{1,15}$/.test(clean)) return clean;

  return null;
}

async function fetchSocialData<T>(path: string): Promise<T> {
  return withRetry(async () => {
    // AbortController provides a timeout mechanism for fetch().
    // If the request takes longer than FETCH_TIMEOUT, the signal aborts it
    // and fetch() throws an AbortError — caught by withRetry for retry.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT);

    try {
      const res = await fetch(`${SOCIALDATA_API}${path}`, {
        headers: {
          Authorization: `Bearer ${SOCIALDATA_KEY}`,
          Accept: "application/json",
        },
        signal: controller.signal,
      });

      if (!res.ok) {
        // Attach status to the error so withRetry can check retryability
        const err: any = new Error(`SocialData ${res.status}: ${path}`);
        err.status = res.status;
        throw err;
      }

      return res.json() as Promise<T>;
    } finally {
      clearTimeout(timeout);
    }
  }, `SocialData ${path}`);
}

async function fetchProfile(
  handle: string,
): Promise<{ id: string; bio: string; followers: number; totalTweets: number; createdAt: string } | null> {
  try {
    const user = await fetchSocialData<SocialDataUser>(`/twitter/user/${encodeURIComponent(handle)}`);
    return {
      id: user.id_str || String(user.id),
      bio: user.description || "",
      followers: user.followers_count || 0,
      totalTweets: user.statuses_count || 0, // Total tweets the account has ever posted
      createdAt: user.created_at || "", // Account creation date (e.g. "Mon Jan 01 00:00:00 +0000 2024")
    };
  } catch (err: any) {
    console.error(`[X] Profile fetch failed for @${handle}:`, err.message);
    return null;
  }
}

// How many date-range chunks to split the timeline into for parallel fetching.
// 4 chunks = 4 parallel search requests, each covering ~6 months of a 2-year window.
const PARALLEL_CHUNKS = 4;

// How many pages to fetch per chunk via cursor pagination.
// 3 pages × ~20 tweets = ~60 tweets per chunk, × 4 chunks = ~240 raw tweets total.
const PAGES_PER_CHUNK = 3;

// Fetch one date-range chunk of tweets using the search endpoint.
// Uses `from:handle since:start until:end` to scope results to a time window,
// then paginates up to PAGES_PER_CHUNK within that window.
async function fetchSearchChunk(handle: string, sinceDate: string, untilDate: string): Promise<SocialDataTweet[]> {
  const tweets: SocialDataTweet[] = [];
  let cursor: string | null = null;

  // Build the search query with Twitter search operators:
  // - from:handle limits to this account's tweets
  // - since:YYYY-MM-DD and until:YYYY-MM-DD scope to a date range
  const query = `from:${handle} since:${sinceDate} until:${untilDate}`;

  for (let page = 0; page < PAGES_PER_CHUNK; page++) {
    try {
      const params = new URLSearchParams({ query, type: "Latest" });
      if (cursor) params.set("cursor", cursor);

      const data = await fetchSocialData<SocialDataPage>(`/twitter/search?${params.toString()}`);
      const pageTweets = data.tweets || [];

      if (pageTweets.length === 0) break;
      tweets.push(...pageTweets);

      if (!data.next_cursor) break;
      cursor = data.next_cursor;
    } catch (err: any) {
      console.error(`[X] Search chunk ${sinceDate}→${untilDate} page ${page} failed:`, err.message);
      break;
    }
  }

  return tweets;
}

// Primary fetch: parallel date-range chunks via the search endpoint.
// Uses the account's creation date to determine the search window so that
// young accounts (e.g. 3 months old) get the same 4 parallel chunks as
// old accounts — just with shorter time ranges per chunk.
// Falls back to a 2-year max window if createdAt is missing or unparseable.
async function fetchTweetsParallel(handle: string, createdAt: string, log: LogFn): Promise<SocialDataTweet[]> {
  const now = new Date();

  // Parse the account creation date from SocialData (Twitter's date format).
  // If parsing fails, fall back to 2 years ago as a safe default.
  const maxLookbackMs = 2 * 365 * 24 * 60 * 60 * 1000;
  const createdDate = new Date(createdAt);
  const accountAgeMs = createdDate.getTime() > 0 ? now.getTime() - createdDate.getTime() : maxLookbackMs;

  // Use the account age as the window, capped at 2 years.
  // A 3-month-old account gets a 3-month window split into 4 chunks (~3 weeks each).
  // A 5-year-old account gets a 2-year window split into 4 chunks (~6 months each).
  const lookbackMs = Math.min(accountAgeMs, maxLookbackMs);
  const startTime = new Date(now.getTime() - lookbackMs);

  // Log the window size so the user can see how wide the search is
  const windowDays = Math.round(lookbackMs / (24 * 60 * 60 * 1000));
  const windowStr =
    lookbackMs >= maxLookbackMs ? "2yr cap" : windowDays >= 30 ? `${Math.round(windowDays / 30)}mo` : `${windowDays}d`;
  log(`Fetching tweets in ${PARALLEL_CHUNKS} parallel chunks (${windowStr} window)...`);

  // Split the window into PARALLEL_CHUNKS equal date ranges.
  const chunkMs = lookbackMs / PARALLEL_CHUNKS;
  const chunks: { since: string; until: string }[] = [];

  for (let i = 0; i < PARALLEL_CHUNKS; i++) {
    const chunkStart = new Date(startTime.getTime() + i * chunkMs);
    const chunkEnd = new Date(startTime.getTime() + (i + 1) * chunkMs);
    // Format as YYYY-MM-DD for the Twitter search since/until operators
    chunks.push({
      since: chunkStart.toISOString().split("T")[0],
      until: chunkEnd.toISOString().split("T")[0],
    });
  }

  // Log each chunk's date range so the user can see how the window was split
  chunks.forEach((c, i) => log(`  Chunk ${i + 1}: ${c.since} → ${c.until}`));

  // Fire all chunk fetches simultaneously — this is the key speedup.
  // 4 parallel requests complete in the time of 1 sequential request.
  // Using allSettled so one failed chunk doesn't discard tweets from the others.
  const settled = await Promise.allSettled(chunks.map((c) => fetchSearchChunk(handle, c.since, c.until)));

  // Extract results from settled promises — failed chunks contribute 0 tweets
  const results: SocialDataTweet[][] = settled.map((s) => (s.status === "fulfilled" ? s.value : []));

  // Log per-chunk results so the user can see which time periods had tweets
  settled.forEach((s, i) => {
    if (s.status === "fulfilled") {
      log(`  Chunk ${i + 1}: ${s.value.length} tweets`);
    } else {
      log(`  Chunk ${i + 1}: failed — ${s.reason?.message || "unknown error"}`);
    }
  });

  // Deduplicate tweets that appear in multiple chunks.
  // Tweets posted near a chunk date boundary can match both the "until" of one
  // chunk and the "since" of the next (Twitter search uses day-level granularity).
  // We deduplicate by tweet ID (id_str) to avoid inflating mention counts and
  // wasting LLM tokens on duplicate content.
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
  if (dupes > 0) log(`  Deduplicated: removed ${dupes} duplicate tweet${dupes === 1 ? "" : "s"}`);

  console.log(`[X] Parallel search fetched ${merged.length} tweets (${dupes} duplicates removed)`);
  return allTweets;
}

// Fallback: sequential cursor-based pagination via the user timeline endpoint.
// Used when the parallel search returns 0 tweets but the profile says the account
// has tweets — this happens with shadow-banned accounts where `from:handle` search
// returns nothing but the timeline endpoint still works.
const FALLBACK_MAX_PAGES = 15;

async function fetchTweetsFallback(userId: string): Promise<SocialDataTweet[]> {
  const allTweets: SocialDataTweet[] = [];
  let cursor: string | null = null;

  console.log(`[X] Falling back to sequential timeline fetch for user ${userId}`);

  for (let page = 0; page < FALLBACK_MAX_PAGES; page++) {
    try {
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

interface FetchResult {
  tweets: SocialDataTweet[];
}

// Main fetch function: tries parallel search first, falls back to sequential
// timeline pagination if search returns nothing for an account that has tweets
// (indicates shadow-ban or search indexing issues).
async function fetchAllTweets(
  handle: string,
  userId: string,
  totalTweets: number,
  createdAt: string,
  log: LogFn,
): Promise<FetchResult> {
  const tweets = await fetchTweetsParallel(handle, createdAt, log);

  // If parallel search returned results, use them.
  if (tweets.length > 0) return { tweets };

  // If the account has tweets but search returned nothing, fall back to timeline.
  // This covers shadow-banned accounts where from:handle search is empty.
  if (totalTweets > 0) {
    console.log(
      `[X] @${handle} has ${totalTweets} tweets but search returned 0 — likely shadow-banned, using fallback`,
    );
    const fallbackTweets = await fetchTweetsFallback(userId);
    return { tweets: fallbackTweets };
  }

  // Account genuinely has no tweets
  return { tweets: [] };
}

// Noise words that indicate engagement farming, not feature descriptions.
// Tweets dominated by these terms get scored lower.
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

// Signal words that indicate a tweet is describing features or utility.
// Tweets with these terms get scored higher.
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
  /🧵/,
  /\bhere'?s\s+(how|what)/i,
  /\bannouncing/i,
  /\bintroduc(e|ing)/i,
  /\bnew:/i,
];

// Pre-compiled regex used inside scoreTweet(). Hoisted to module level
// so it's created once instead of on every call — scoreTweet() runs
// 200-500 times per check, so this avoids thousands of regex compilations.
const URL_PATTERN = /https?:\/\/\S+/;

// Score a tweet on how likely it is to contain feature/utility info.
// Higher score = more likely to be relevant for claim extraction.
function scoreTweet(text: string): number {
  let score = 0;

  // Length is the strongest signal — feature descriptions are detailed
  score += Math.min(text.length / 50, 6);

  // Boost for signal words (feature-related terminology)
  for (const pattern of SIGNAL_PATTERNS) {
    if (pattern.test(text)) score += 1.5;
  }

  // Penalize noise (engagement farming, price talk)
  for (const pattern of NOISE_PATTERNS) {
    if (pattern.test(text)) score -= 3;
  }

  // Boost tweets with URLs — often link to product pages or docs
  if (URL_PATTERN.test(text)) score += 1;

  // Boost tweets with line breaks — structured content, not one-liners
  // Using split instead of a global regex to avoid stateful lastIndex issues
  const lineBreaks = text.split("\n").length - 1;
  if (lineBreaks >= 2) score += 1.5;

  return score;
}

// Process raw tweets: filter out RTs/quotes, score remaining tweets,
// and return the best ones for the LLM.
function processTweets(raw: SocialDataTweet[], log: LogFn): string[] {
  // Filter out retweets and quote tweets
  const originals = raw.filter((t) => !t.retweeted_status && !t.is_quote_status);
  const rtCount = raw.length - originals.length;
  log(`Processing: ${raw.length} raw → ${originals.length} originals (${rtCount} RTs/quotes removed)`);

  // Score and rank tweets by relevance to feature/utility content.
  const scored: { text: string; score: number }[] = [];
  for (const t of originals) {
    const text = (t.full_text || t.text || "").trim();
    if (text.length >= MIN_TWEET_LENGTH) {
      scored.push({ text, score: scoreTweet(text) });
    }
  }
  scored.sort((a, b) => b.score - a.score);

  // Count how many tweets were too short (under MIN_TWEET_LENGTH chars)
  const tooShort = originals.length - scored.length;
  log(
    `Scoring: ${originals.length} tweets → ${scored.length} passed length filter (${tooShort} under ${MIN_TWEET_LENGTH} chars)`,
  );

  const best = scored.slice(0, TWEETS_TO_LLM).map((t) => t.text);

  // Show score range so the user can see quality distribution
  if (scored.length > 0) {
    const topScore = scored[0].score.toFixed(1);
    const bottomScore = scored[scored.length - 1].score.toFixed(1);
    log(`Score range: ${topScore} (best) → ${bottomScore} (worst), sending top ${best.length} to LLM`);
  }

  console.log(`[X] ${originals.length} originals → ${scored.length} after length filter → ${best.length} sent to LLM`);

  return best;
}

// Prompt that extracts structured claims with browser-agent-friendly verification
// instructions. Only extracts LIVE features (ignores roadmap/upcoming/teased).
// Each claim includes a `verify` field describing how a bot should test the
// feature on the project's website (click buttons, fill forms, check outputs).
const SYSTEM_PROMPT = `You extract concrete utility claims from a crypto project's X/Twitter account. Given a bio and recent tweets, list ONLY features that are already live and usable — skip anything announced, teased, or roadmapped but not yet launched.

Respond with JSON only, no markdown fences:
{
  "claims": [
    {
      "claim": "Buy bot widget",
      "mentions": 8,
      "verify": "Click 'Buy Bot' or 'Widgets' in nav, look for widget builder UI",
      "details": ["Custom fonts and colors", "Blacklist filter for spam"]
    }
  ]
}

Rules:
- "claim": short phrase (under 12 words) naming one distinct product, widget, tool, or feature that a user can independently access and use
- "mentions": total count of tweets referencing this claim OR any of its details
- "verify": a short navigation hint for a browser bot — which nav link, button, or page section to check. Keep under 20 words. Example: "Click 'Swap' in nav, look for token input form"
- "details": array of updates, configuration options, or improvements specific to THIS feature (e.g. "Custom color themes", "Added TTS support"). Each detail under 10 words. Use empty array [] if none
- IMPORTANT: each independently usable feature gets its own claim. Do NOT lump multiple distinct products/widgets/tools into one umbrella claim. If a project has a chat widget AND a buy bot AND a donation system, those are 3 separate claims, not sub-features of one "widgets" claim
- Only group things in "details" that are configuration options, updates, or improvements to that specific feature
- ONLY include features that tweets describe as already live, shipped, or usable right now
- SKIP anything described as "coming soon", "in development", "roadmap", "planned", "announcing soon", or "stay tuned"
- Max 10 top-level claims, ranked by mention count (most mentioned first)
- Skip: price talk, memes, engagement farming, partnerships, roadmap promises
- If there are no concrete live claims, return an empty claims array`;

function buildUserMessage(bio: string, tweets: string[]): string {
  const parts: string[] = [];
  parts.push(`Bio: ${bio}`);
  const tweetBlock = tweets.map((t, i) => `Tweet ${i + 1}: ${t}`).join("\n\n");
  if (tweetBlock) parts.push(`Tweets (ranked by relevance):\n${tweetBlock}`);
  return parts.join("\n\n");
}

// Result from a single LLM call — structured claims plus token usage for cost tracking.
interface ModelResult {
  claims: ExtractedClaim[];
  inputTokens: number;
  outputTokens: number;
}

// Call a Claude model to extract claims, and return the token usage alongside the claims.
// The Anthropic SDK includes `response.usage.input_tokens` and `response.usage.output_tokens`
// on every response, so we can calculate exact costs per call.
async function extractClaimsWithModel(model: string, userMessage: string): Promise<ModelResult> {
  try {
    // Wrap the LLM call in withRetry — transient Anthropic API errors (overloaded,
    // rate limited) will be retried with backoff. Non-retryable errors (auth, bad
    // request) throw immediately.
    const response = await withRetry(async () => {
      // Race the API call against a timeout. If Sonnet takes longer than
      // LLM_TIMEOUT, we abort and let withRetry handle the retry.
      // The timer is cleared on success to avoid keeping a handle alive in
      // the Node.js event loop for the full 30s after the call resolves.
      let timer: ReturnType<typeof setTimeout>;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${model} timed out after ${LLM_TIMEOUT}ms`)), LLM_TIMEOUT);
      });

      try {
        return await Promise.race([
          anthropic.messages.create({
            model,
            max_tokens: 2048,
            system: SYSTEM_PROMPT,
            messages: [{ role: "user", content: userMessage }],
          }),
          timeoutPromise,
        ]);
      } finally {
        clearTimeout(timer!);
      }
    }, `${model} extraction`);

    // Extract the text content from the response
    let text = response.content[0].type === "text" ? response.content[0].text : "";

    // Strip markdown code fences that some models wrap around JSON
    text = text
      .replace(/^```(?:json)?\s*\n?/i, "")
      .replace(/\n?```\s*$/i, "")
      .trim();

    const parsed = JSON.parse(text) as { claims?: RawClaim[] };
    const rawClaims: RawClaim[] = Array.isArray(parsed.claims) ? parsed.claims : [];

    // Validate each claim object has the required fields.
    // If the LLM returns a malformed claim (missing fields), skip it
    // rather than crashing downstream code that expects the full shape.
    const claims: ExtractedClaim[] = rawClaims
      .filter((c): c is RawClaim & { claim: string; verify: string } =>
        !!c && typeof c.claim === "string" && typeof c.verify === "string",
      )
      .map((c) => ({
        claim: c.claim,
        mentions: typeof c.mentions === "number" ? c.mentions : 0,
        verify: c.verify,
        // Parse details array — filter to only valid strings, omit if empty
        ...(Array.isArray(c.details) && c.details.length > 0
          ? { details: c.details.filter((d): d is string => typeof d === "string" && d.trim().length > 0) }
          : {}),
      }));

    // Return claims plus actual token counts from the API response
    return {
      claims,
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    };
  } catch (err: any) {
    console.error(`[X] ${model} analysis failed:`, err.message);
    // On failure, return zero usage — we still got billed for the input tokens
    // but we can't know the exact count without a successful response
    return { claims: [], inputTokens: 0, outputTokens: 0 };
  }
}

// Optional log callback type — when provided, analyzeTwitter sends progress
// updates that the server can stream to the frontend via SSE.
export type LogFn = (message: string) => void;

// No-op logger used when no callback is provided (keeps code clean).
const noop: LogFn = () => {};

export async function analyzeTwitter(twitterUrl: string, log: LogFn = noop): Promise<TwitterAnalysis | null> {
  if (!SOCIALDATA_KEY) {
    log("SOCIALDATA_API_KEY not set — skipping X analysis");
    console.warn("[X] SOCIALDATA_API_KEY not set, skipping analysis");
    return null;
  }

  const handle = extractHandle(twitterUrl);
  if (!handle) {
    log(`Could not extract handle from "${twitterUrl}"`);
    return null;
  }

  log(`Fetching @${handle} profile...`);
  const profile = await fetchProfile(handle);
  if (!profile) {
    log(`Could not fetch profile for @${handle}`);
    return null;
  }
  log(`@${handle}: ${profile.followers.toLocaleString()} followers, ${profile.totalTweets.toLocaleString()} tweets`);

  // Fetch tweets in parallel using date-range chunks via the search endpoint.
  // Uses the account's creation date to size the search window — young accounts
  // get tighter chunks so all 4 parallel fetches return useful data.
  // Falls back to sequential timeline pagination if search returns nothing
  // (shadow-banned accounts where from:handle search is empty).
  const { tweets: allTweets } = await fetchAllTweets(
    handle,
    profile.id,
    profile.totalTweets,
    profile.createdAt,
    log,
  );
  log(`Fetched ${allTweets.length} raw tweets total`);
  const best = processTweets(allTweets, log);

  if (best.length === 0 && !profile.bio) {
    log("No quality content found — skipping LLM analysis");
    return null;
  }

  const userMessage = buildUserMessage(profile.bio, best);

  // Run Sonnet to extract claims from the tweets
  log("Sending tweets to Sonnet 4.5...");
  const sonnetResult = await extractClaimsWithModel("claude-sonnet-4-5-20250929", userMessage);
  log(
    `Sonnet: ${sonnetResult.claims.length} claims (${sonnetResult.inputTokens} in / ${sonnetResult.outputTokens} out tokens)`,
  );

  // ============================
  // Build cost breakdown from actual API usage
  // ============================

  // SocialData charges per ITEM returned: $0.0002 per tweet + $0.0002 for the profile.
  // 500 tweets + 1 profile = 501 items × $0.0002 = ~$0.10 per check.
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

  return {
    handle,
    bio: profile.bio,
    followers: profile.followers,
    claims: sonnetResult.claims,
    tweetsUsed: best, // The top-ranked tweets that were sent to the LLM
    cost,
  };
}
