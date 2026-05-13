import { ExtractedClaim } from './claim';
import { Token } from './token';
import { TwitterAnalysisResult } from './twitter';
import { VerificationResult } from './verification';

// ====================================================================
// Domain check types — classification of a token's linked website
// ====================================================================

/** Classification of a token's website domain. */
export type DomainType = 'custom' | 'developer' | 'social' | 'aggregator' | 'free-builder' | 'blocked' | 'unknown';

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
  | 'full_cache'
  // Token + claims exist but claims are not yet verified — only browser agent runs.
  | 'claims_cached'
  // Token exists but no claims extracted yet — skips metadata fetch.
  | 'token_cached'
  // Nothing cached (or force re-scan) — full pipeline from scratch.
  | 'fresh';

// ====================================================================
// VerificationPipelineResult — the single unified response returned by
// the verification pipeline endpoint. Includes all stage outputs so
// the frontend doesn't need to call multiple endpoints.
// ====================================================================

/** Unified response from the verification pipeline (stages 1+2). */
export interface VerificationPipelineResult {
  /** True when the pipeline was skipped because another run is already in progress for this token. */
  skipped?: boolean;
  /** Token metadata (null when token not found). */
  tokenResult?: Token;
  /** Domain classification result (null when no website linked). */
  domainCheckResult: DomainCheckResult | null;
  /** Twitter claim extraction result (null when no twitter linked). */
  twitterResult: TwitterAnalysisResult | null;
  /** Extracted claims for this token (present after Stage 2 completes). */
  claims?: ExtractedClaim[];
  /** Browser agent verification result (null when claims not yet verified). */
  verificationResult: VerificationResult | null;
  /** BullMQ job ID for the enqueued verification (present when stage 3 is queued). */
  jobId?: string;
  /** Cache status describing which pipeline stages were skipped. */
  cacheStatus: CacheStatus;
  /** Top-level error message, e.g. `"Token not found"`. */
  error?: string;
  /**
   * Set to `'service_error'` when the pipeline aborted because an upstream
   * dependency was unavailable (e.g. SocialData credit exhaustion). The
   * frontend renders a generic "service issue" alert in this case.
   */
  status?: 'service_error';
}

// ====================================================================
// VerificationStatusResponse — returned by the status polling endpoint.
// The frontend uses this to determine what to render on /verify/:address.
// ====================================================================

/** Possible states for a token's verification lifecycle. */
export type VerificationStatus = 'not_found' | 'processing' | 'no_claims' | 'queued' | 'completed' | 'service_error';

/** Response from `GET /api/v1/verifications/:address/status`. */
export interface VerificationStatusResponse {
  /** Current lifecycle state of the verification for this token. */
  status: VerificationStatus;
  /** Token metadata (present when stages 1+2 have completed). */
  tokenResult?: Token;
  /** Domain classification (present when stages 1+2 have completed). */
  domainCheckResult?: DomainCheckResult | null;
  /** Twitter analysis (present when stages 1+2 have completed). */
  twitterResult?: TwitterAnalysisResult | null;
  /** Extracted claims (present when stages 1+2 have completed). */
  claims?: ExtractedClaim[];
  /** BullMQ job ID (present when status is 'queued'). */
  jobId?: string;
  /** Browser agent results (present when status is 'completed'). */
  verificationResult?: VerificationResult | null;
  /** Cache status (present when status is 'completed'). */
  cacheStatus?: CacheStatus;
}
