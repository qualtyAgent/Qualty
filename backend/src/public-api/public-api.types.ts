import { SprintCheckStatus } from '../types/sprinter';
import { Token } from '../types/token';
import { ClaimStatus, ClaimVerdict } from '../types/verification';

/**
 * A single claim verdict in the public API response.
 * Derived from ClaimVerdict via Pick — strips internal fields
 * (reasonCode, confidence, preconditionsMissing) to keep the
 * external contract simple and stable.
 */
export type PublicApiClaimVerdict = Pick<ClaimVerdict, 'claim' | 'evidence'> & {
  /** Verdict status, or `pending` when browser verification hasn't run yet. */
  status: ClaimStatus | 'pending';
};

/**
 * Full scan verification section.
 * - `completed` — all claims have been verified by the browser agent
 * - `pending` — claims extracted but not all verified yet
 * - `not_verified` — no scan has been run for this token
 */
export interface PublicApiFullScanResult {
  /** Current state of the full scan for this token. */
  status: 'completed' | 'pending' | 'not_verified';
  /** Claim verdicts. Empty array when status is `not_verified`. */
  claims: PublicApiClaimVerdict[];
}

/**
 * Quick scan (sprinter) section.
 * - `completed` — a sprint has been run and results are cached
 * - `not_scanned` — no quick scan has been run for this token
 */
export interface PublicApiQuickScanResult {
  /** Current state of the quick scan for this token. */
  status: 'completed' | 'not_scanned';
  /** CA check result — only present when status is `completed`. */
  caStatus?: SprintCheckStatus;
  /** Twitter/X social link check — only present when status is `completed`. */
  socialsStatus?: SprintCheckStatus;
  /** Whether the site was unreachable — only present when status is `completed`. */
  siteUnreachable?: boolean;
}

/**
 * Top-level response from `GET /api/v1/tokens/:address`.
 * Derives token identity fields from the domain Token type.
 * Always includes both `fullScanResult` and `quickScanResult` sections with
 * explicit status fields, so consumers never have to guess what's available.
 */
export type PublicApiResponse = Pick<Token, 'address' | 'symbol' | 'image'> & {
  /** Full scan verification section — claims + verdicts. */
  fullScanResult: PublicApiFullScanResult;
  /** Quick scan (sprinter) section — CA + socials checks. */
  quickScanResult: PublicApiQuickScanResult;
};
