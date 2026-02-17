// ============================================
// config.ts — Constants, pricing, and shared singletons for the Twitter agent
// ============================================
// All tunable parameters in one place. Imported by every other module
// in twitterAgent/ so changes propagate everywhere automatically.

// Anthropic SDK for calling Claude Sonnet (claim extraction)
import Anthropic from '@anthropic-ai/sdk';

function readBoundedFloatEnv(name: string, fallback: number, min = 0, max = 1): number {
  const raw = Number.parseFloat(process.env[name] || '');
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, raw));
}

// ============================================
// Pricing constants (per-unit rates from each API provider)
// ============================================

// SocialData charges $0.0002 per item returned (each tweet or profile counts as 1 item).
// 500 tweets + 1 profile = 501 items × $0.0002 = ~$0.10 per check.
export const SOCIALDATA_COST_PER_ITEM = 0.0002;

// Claude Sonnet pricing: $3 per million input tokens, $15 per million output tokens.
// We convert to per-token rates for easy multiplication.
export const SONNET_INPUT_RATE = 3 / 1_000_000;
export const SONNET_OUTPUT_RATE = 15 / 1_000_000;

// ============================================
// SocialData API configuration
// ============================================

// Base URL for the SocialData.tools API (Twitter data provider).
export const SOCIALDATA_API = 'https://api.socialdata.tools';

// API key loaded from environment — if not set, twitter analysis is skipped entirely.
export const SOCIALDATA_KEY = process.env.SOCIALDATA_API_KEY || '';

// ============================================
// Tweet fetching configuration
// ============================================

// Number of parallel date-range chunks for tweet fetching.
// The account's tweet history is split into this many chunks and fetched simultaneously.
export const PARALLEL_CHUNKS = 4;

// How many pages to fetch per chunk via cursor pagination.
// Each page typically returns ~20 tweets.
export const PAGES_PER_CHUNK = 3;

// Maximum pages for the fallback sequential timeline fetch.
// Used when the search API returns 0 results (shadow-banned accounts).
export const FALLBACK_MAX_PAGES = 15;

// ============================================
// Timeouts
// ============================================

// Timeout for SocialData API calls (profile fetch, tweet search, etc.)
export const FETCH_TIMEOUT = 10_000;

// Timeout for Claude Sonnet claim extraction
export const LLM_TIMEOUT = 30_000;

// Claim extraction should be deterministic so minor upstream ordering changes
// don't cause large shifts in extracted claim wording.
export const CLAIM_EXTRACTION_TEMPERATURE = readBoundedFloatEnv('VERIFY_CLAIM_EXTRACTION_TEMPERATURE', 0);

// ============================================
// Retry configuration for transient failures
// ============================================

// Maximum number of retry attempts for failed API calls.
export const MAX_RETRIES = 3;

// Base delay between retries (multiplied by 2^attempt for exponential backoff).
// Attempt 0 = 500ms, attempt 1 = 1000ms, attempt 2 = 2000ms.
export const RETRY_BASE_DELAY = 500;

// HTTP status codes that indicate a transient failure worth retrying.
// 429 = rate limited, 5xx = server errors.
export const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503, 504]);

// ============================================
// Anthropic client singleton
// ============================================

// Create the Anthropic client (reads ANTHROPIC_API_KEY from env).
// Shared across all LLM calls in the twitter agent.
export const anthropic = new Anthropic();
