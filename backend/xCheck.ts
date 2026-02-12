import Anthropic from "@anthropic-ai/sdk";
import { TwitterAnalysis, ExtractedClaim, CostBreakdown } from "./types";

interface SocialDataUser {
  id: number;
  id_str: string;
  description: string;
  followers_count: number;
  statuses_count: number;
  created_at: string;
}

interface SocialDataTweet {
  id: number;
  id_str: string;
  full_text?: string;
  text?: string;
  tweet_created_at: string;
  retweeted_status?: object;
  is_quote_status?: boolean;
}

interface SocialDataPage {
  tweets: SocialDataTweet[];
  next_cursor?: string;
}

interface RawClaim {
  claim?: string;
  mentions?: number;
  verify?: string;
  details?: unknown[];
}

// ============================
// Pricing constants (per-unit rates from each API provider)
// ============================

const SOCIALDATA_COST_PER_ITEM = 0.0002;

const SONNET_INPUT_RATE = 3 / 1_000_000;
const SONNET_OUTPUT_RATE = 15 / 1_000_000;

const SOCIALDATA_API = "https://api.socialdata.tools";
const SOCIALDATA_KEY = process.env.SOCIALDATA_API_KEY || "";
const anthropic = new Anthropic();

const TWEETS_TO_LLM = 50;

const MIN_TWEET_LENGTH = 80;

// Timeout for SocialData API calls
const FETCH_TIMEOUT = 10_000;

// Timeout for Claude Sonnet claim extraction
const LLM_TIMEOUT = 30_000;

// Retry configuration for transient failures (network errors, 5xx responses).
const MAX_RETRIES = 3;
const RETRY_BASE_DELAY = 500;

const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503, 504]);

async function withRetry<T>(fn: () => Promise<T>, label: string): Promise<T> {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastError = err;

      const status = err.status ?? err.statusCode;
      if (typeof status === "number" && !RETRYABLE_STATUS_CODES.has(status)) {
        throw err;
      }

      if (attempt === MAX_RETRIES - 1) break;

      const delay = RETRY_BASE_DELAY * Math.pow(2, attempt);
      console.log(`[X] ${label} attempt ${attempt + 1} failed: ${err.message} — retrying in ${delay}ms`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  throw lastError!;
}

const NON_HANDLE_PATHS = new Set([
  "i",
  "intent",
  "search",
  "home",
  "explore",
  "notifications",
  "messages",
  "settings",
  "hashtag",
  "compose",
]);

function extractHandle(twitterUrl: string): string | null {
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
      totalTweets: user.statuses_count || 0,
      createdAt: user.created_at || "",
    };
  } catch (err: any) {
    console.error(`[X] Profile fetch failed for @${handle}:`, err.message);
    return null;
  }
}

const PARALLEL_CHUNKS = 4;

// How many pages to fetch per chunk via cursor pagination.
const PAGES_PER_CHUNK = 3;

async function fetchSearchChunk(handle: string, sinceDate: string, untilDate: string): Promise<SocialDataTweet[]> {
  const tweets: SocialDataTweet[] = [];
  let cursor: string | null = null;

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

async function fetchTweetsParallel(handle: string, createdAt: string, log: LogFn): Promise<SocialDataTweet[]> {
  const now = new Date();

  const maxLookbackMs = 2 * 365 * 24 * 60 * 60 * 1000;
  const createdDate = new Date(createdAt);
  const accountAgeMs = createdDate.getTime() > 0 ? now.getTime() - createdDate.getTime() : maxLookbackMs;

  const lookbackMs = Math.min(accountAgeMs, maxLookbackMs);
  const startTime = new Date(now.getTime() - lookbackMs);

  const windowDays = Math.round(lookbackMs / (24 * 60 * 60 * 1000));
  const windowStr =
    lookbackMs >= maxLookbackMs ? "2yr cap" : windowDays >= 30 ? `${Math.round(windowDays / 30)}mo` : `${windowDays}d`;
  log(`Fetching tweets in ${PARALLEL_CHUNKS} parallel chunks (${windowStr} window)...`);

  const chunkMs = lookbackMs / PARALLEL_CHUNKS;
  const chunks: { since: string; until: string }[] = [];

  for (let i = 0; i < PARALLEL_CHUNKS; i++) {
    const chunkStart = new Date(startTime.getTime() + i * chunkMs);
    const chunkEnd = new Date(startTime.getTime() + (i + 1) * chunkMs);
    chunks.push({
      since: chunkStart.toISOString().split("T")[0],
      until: chunkEnd.toISOString().split("T")[0],
    });
  }

  chunks.forEach((c, i) => log(`  Chunk ${i + 1}: ${c.since} → ${c.until}`));

  const settled = await Promise.allSettled(chunks.map((c) => fetchSearchChunk(handle, c.since, c.until)));

  const results: SocialDataTweet[][] = settled.map((s) => (s.status === "fulfilled" ? s.value : []));

  settled.forEach((s, i) => {
    if (s.status === "fulfilled") {
      log(`  Chunk ${i + 1}: ${s.value.length} tweets`);
    } else {
      log(`  Chunk ${i + 1}: failed — ${s.reason?.message || "unknown error"}`);
    }
  });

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

async function fetchAllTweets(
  handle: string,
  userId: string,
  totalTweets: number,
  createdAt: string,
  log: LogFn,
): Promise<FetchResult> {
  const tweets = await fetchTweetsParallel(handle, createdAt, log);

  if (tweets.length > 0) return { tweets };

  if (totalTweets > 0) {
    console.log(
      `[X] @${handle} has ${totalTweets} tweets but search returned 0 — likely shadow-banned, using fallback`,
    );
    const fallbackTweets = await fetchTweetsFallback(userId);
    return { tweets: fallbackTweets };
  }

  return { tweets: [] };
}

// Noise words that indicate engagement farming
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

const URL_PATTERN = /https?:\/\/\S+/;

function scoreTweet(text: string): number {
  let score = 0;

  score += Math.min(text.length / 50, 6);

  for (const pattern of SIGNAL_PATTERNS) {
    if (pattern.test(text)) score += 1.5;
  }

  for (const pattern of NOISE_PATTERNS) {
    if (pattern.test(text)) score -= 3;
  }

  if (URL_PATTERN.test(text)) score += 1;

  const lineBreaks = text.split("\n").length - 1;
  if (lineBreaks >= 2) score += 1.5;

  return score;
}

function processTweets(raw: SocialDataTweet[], log: LogFn): string[] {
  const originals = raw.filter((t) => !t.retweeted_status && !t.is_quote_status);
  const rtCount = raw.length - originals.length;
  log(`Processing: ${raw.length} raw → ${originals.length} originals (${rtCount} RTs/quotes removed)`);

  const scored: { text: string; score: number }[] = [];
  for (const t of originals) {
    const text = (t.full_text || t.text || "").trim();
    if (text.length >= MIN_TWEET_LENGTH) {
      scored.push({ text, score: scoreTweet(text) });
    }
  }
  scored.sort((a, b) => b.score - a.score);

  const tooShort = originals.length - scored.length;
  log(
    `Scoring: ${originals.length} tweets → ${scored.length} passed length filter (${tooShort} under ${MIN_TWEET_LENGTH} chars)`,
  );

  const best = scored.slice(0, TWEETS_TO_LLM).map((t) => t.text);

  if (scored.length > 0) {
    const topScore = scored[0].score.toFixed(1);
    const bottomScore = scored[scored.length - 1].score.toFixed(1);
    log(`Score range: ${topScore} (best) → ${bottomScore} (worst), sending top ${best.length} to LLM`);
  }

  console.log(`[X] ${originals.length} originals → ${scored.length} after length filter → ${best.length} sent to LLM`);

  return best;
}

// Prompt that extracts structured claims with browser-agent-friendly verification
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

interface ModelResult {
  claims: ExtractedClaim[];
  inputTokens: number;
  outputTokens: number;
}

async function extractClaimsWithModel(model: string, userMessage: string): Promise<ModelResult> {
  try {
    const response = await withRetry(async () => {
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

    let text = response.content[0].type === "text" ? response.content[0].text : "";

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
      .filter(
        (c): c is RawClaim & { claim: string; verify: string } =>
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
  const { tweets: allTweets } = await fetchAllTweets(handle, profile.id, profile.totalTweets, profile.createdAt, log);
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
