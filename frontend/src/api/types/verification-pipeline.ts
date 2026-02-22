import type { Token } from "./token";
import type { TwitterAnalysis } from "./twitter";
import type { VerificationResult } from "./verification";

// ====================================================================
// Domain check types — classification of a token's linked website
// ====================================================================

/** Classification of a token's website domain. */
export type DomainType = "custom" | "developer" | "social" | "aggregator" | "free-builder" | "unknown";

/** Result of classifying a token's website domain against known blocklists. */
export interface DomainCheckResult {
  /** Whether the domain passed the check (custom/developer pass, social/aggregator/free-builder fail). */
  passed: boolean;
  /** Human-readable reason for failure, e.g. `"Social link (x.com)"`. */
  reason?: string;
  /** Classification of the domain type. */
  domainType: DomainType;
}

// ====================================================================
// Cache status — describes how much of the pipeline was served from DB
// vs. freshly computed. Included in the response so the frontend can
// show cache badges and the user knows whether results are cached.
// ====================================================================

/** How much of the pipeline was served from the DB cache. */
export type CacheStatus =
  // Token + claims + all claims verified — fully cached, no API calls needed.
  | "full_cache"
  // Token + claims exist but claims are not yet verified — only browser agent runs.
  | "claims_cached"
  // Token exists but no claims extracted yet — skips metadata fetch.
  | "token_cached"
  // Nothing cached (or force re-scan) — full pipeline from scratch.
  | "fresh";

// ====================================================================
// VerificationPipelineResult — the single unified response returned by
// the verification pipeline endpoint. Includes all stage outputs so
// the frontend doesn't need to call multiple endpoints.
// ====================================================================

/** Unified response from the verification pipeline. */
export interface VerificationPipelineResult {
  /** Token metadata (absent when token not found). */
  tokenResult?: Token;
  /** Domain classification result (null when no website linked). */
  domainCheckResult: DomainCheckResult | null;
  /** Twitter claim extraction result (null when no twitter linked). */
  twitterResult: TwitterAnalysis | null;
  /** Browser agent verification result (null when claims not yet verified). */
  verificationResult: VerificationResult | null;
  /** Cache status describing which pipeline stages were skipped. */
  cacheStatus: CacheStatus;
  /** Top-level error message, e.g. `"Token not found"`. */
  error?: string;
}
