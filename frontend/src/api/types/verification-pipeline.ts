import type { ExtractedClaim } from "./claim";
import type { Token } from "./token";
import type { TwitterAnalysis } from "./twitter";
import type { VerificationResult } from "./verification";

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

/**
 * How much of the pipeline was served from the DB cache.
 *
 * Included in the response so the frontend can show cache badges
 * and the user knows whether results are cached.
 */
export type CacheStatus =
  // Token + claims + all claims verified — fully cached, no API calls needed.
  | "full_cache"
  // Token + claims exist but not yet verified — only browser agent runs.
  | "claims_cached"
  // Token exists but no claims extracted yet — skips metadata fetch.
  | "token_cached"
  // Nothing cached (or force re-verify) — full pipeline from scratch.
  | "fresh";

/** Unified response from the verification pipeline — includes all stage outputs. */
export interface VerificationPipelineResult {
  /** Token metadata (absent when token not found). */
  tokenResult?: Token;
  /** Domain classification result (null when no website linked). */
  domainCheckResult: DomainCheckResult | null;
  /** Twitter claim extraction result (null when no twitter linked). */
  twitterResult: TwitterAnalysis | null;
  /** Extracted claims for this token (present after stage 2 completes). */
  claims?: ExtractedClaim[];
  /** BullMQ job ID for the enqueued verification (present when stage 3 is queued). */
  jobId?: string;
  /** Browser agent verification result (null when claims not yet verified). */
  verificationResult: VerificationResult | null;
  /** Cache status describing which pipeline stages were skipped. */
  cacheStatus: CacheStatus;
  /** Top-level error message, e.g. `"Token not found"`. */
  error?: string;
  /**
   * Set to `"service_error"` when the pipeline aborted because an upstream
   * dependency was unavailable. Frontend renders a generic "service issue"
   * alert in this case instead of the no-claims message.
   */
  status?: "service_error";
}

// ====================================================================
// Verification status — returned by the polling endpoint used by
// the /verify/:address page to determine what to render.
// ====================================================================

/** Possible lifecycle states for a token's verification. */
export type VerificationStatus = "not_found" | "processing" | "no_claims" | "queued" | "completed" | "service_error";

/** Response from `GET /api/v1/verifications/:address/status`. */
export interface VerificationStatusResponse {
  /** Current lifecycle state. */
  status: VerificationStatus;
  /** Token metadata (present when stages 1+2 have completed). */
  tokenResult?: Token;
  /** Domain classification (present when stages 1+2 have completed). */
  domainCheckResult?: DomainCheckResult | null;
  /** Twitter analysis (present when stages 1+2 have completed). */
  twitterResult?: TwitterAnalysis | null;
  /** Extracted claims (present when stages 1+2 have completed). */
  claims?: ExtractedClaim[];
  /** BullMQ job ID (present when status is 'queued'). */
  jobId?: string;
  /** Browser agent results (present when status is 'completed'). */
  verificationResult?: VerificationResult | null;
  /** Cache status (present when status is 'completed'). */
  cacheStatus?: CacheStatus;
}
