// ============================================
// utils.ts — Shared utilities for the Twitter agent
// ============================================
// Small helper functions used across multiple twitter agent files.
// withRetry is used by both socialData.ts and prompt.ts.
// extractHandle is used by index.ts.

// Retry config constants
import { MAX_RETRIES, RETRY_BASE_DELAY, RETRYABLE_STATUS_CODES } from "./config";

// ============================================
// withRetry — Retry wrapper with exponential backoff
// ============================================
// Wraps an async function and retries it on transient failures (network errors, 5xx).
// Non-retryable status codes (400, 401, 403, 404) fail immediately.
// Exponential backoff: 500ms → 1000ms → 2000ms between attempts.
//
// Usage:
//   const data = await withRetry(() => fetch(url), "SocialData /twitter/user");
export async function withRetry<T>(fn: () => Promise<T>, label: string): Promise<T> {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastError = err;

      // Check if this error has an HTTP status code that we should NOT retry
      // (e.g., 404 Not Found, 401 Unauthorized — retrying won't help)
      const status = err.status ?? err.statusCode;
      if (typeof status === "number" && !RETRYABLE_STATUS_CODES.has(status)) {
        throw err;
      }

      // If we've used all retries, break out and throw
      if (attempt === MAX_RETRIES - 1) break;

      // Exponential backoff: 500ms, 1000ms, 2000ms
      const delay = RETRY_BASE_DELAY * Math.pow(2, attempt);
      console.log(`[X] ${label} attempt ${attempt + 1} failed: ${err.message} — retrying in ${delay}ms`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  throw lastError!;
}

// ============================================
// extractHandle — Parse X/Twitter handle from URL or raw text
// ============================================
// Accepts various formats:
//   "https://x.com/uniswap"      → "uniswap"
//   "https://twitter.com/@dex"   → "dex"
//   "@uniswap"                   → "uniswap"
//   "uniswap"                    → "uniswap"
// Returns null if the URL points to a non-profile page (search, settings, etc.)
// or can't be parsed.

// Set of X/Twitter URL paths that are NOT user profiles.
// e.g., x.com/search, x.com/settings, x.com/home — these look like handles
// in the URL but are actually platform pages.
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

export function extractHandle(twitterUrl: string): string | null {
  // Try to match a full URL like https://x.com/uniswap or https://twitter.com/@dex
  const match = twitterUrl.match(/(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/(@?[\w]+)/i);
  if (match) {
    // Strip leading @ if present
    const handle = match[1].replace(/^@/, "");
    // Filter out platform pages that look like handles
    if (NON_HANDLE_PATHS.has(handle.toLowerCase())) return null;
    return handle;
  }

  // Fallback: treat the input as a raw handle (with optional @ prefix).
  // Valid Twitter handles are 1-15 word characters.
  const clean = twitterUrl.trim().replace(/^@/, "");
  if (/^[\w]{1,15}$/.test(clean)) return clean;

  return null;
}
