import { Token } from './token';
import { DomainCheckResult } from './verification-pipeline';

// ====================================================================
// Sprinter types — fast website scanning for CA presence + social links.
// These types are shared between the backend sprinter module and the
// frontend API types layer.
// ====================================================================

/** Traffic-light verdict for a single sprinter check. */
export type SprintCheckStatus =
  // The expected value was found and matches the token metadata.
  | 'match'
  // A value was found but it differs from the token metadata.
  | 'mismatch'
  // The expected value was not found on any crawled page.
  | 'not_found';

/** Which aspect of the website is being checked. */
export type SprintCheckType = 'ca' | 'social_twitter';

/** Result of a single sprinter check (CA presence, social link match, etc.). */
export interface SprintCheckResult {
  /** Which check this result belongs to (e.g. 'ca' or 'social_twitter'). */
  type: SprintCheckType;
  /** Traffic-light verdict: match (green), mismatch (red), or not_found (yellow). */
  status: SprintCheckStatus;
  /** Human-readable explanation of what was found (or not found). */
  summary: string;
  /** What we expected to find (e.g. the token's CA or twitter handle). */
  expected?: string;
  /** What was actually found on the site (if anything). */
  found?: string;
  /** URL of the page where the match/mismatch was detected. */
  foundOnUrl?: string;
}

/**
 * Response from `GET /api/v1/sprint/:address`.
 * Tells the frontend whether a scan is completed, in progress, or not found (404).
 */
export type SprintStatusResponse = { status: 'completed'; result: SprintResult } | { status: 'in_progress' };

/** Full result payload from a Sprinter scan. */
export interface SprintResult {
  /** Token metadata fetched from DexScreener / pump.fun (absent when token not found). */
  tokenResult?: Token;
  /** Domain classification of the token's website (null if no website). */
  domainCheckResult: DomainCheckResult | null;
  /** Individual check results (CA, Twitter/X). */
  checks: SprintCheckResult[];
  /** URLs of all pages that were actually visited during the crawl. */
  pagesVisited: string[];
  /** Total wall-clock time for the entire sprint in milliseconds. */
  durationMs: number;
  /** True when the website couldn't be reached (DNS, timeout, Cloudflare). */
  siteUnreachable: boolean;
  /** Top-level error message (e.g. "Token has no website"). */
  error?: string;
}
