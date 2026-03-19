import { SprintCheckStatus } from '../types/sprinter';
import { Token } from '../types/token';
import { ClaimStatus, ClaimVerdict } from '../types/verification';

/**
 * A single claim verdict in the public API response.
 * Derived from ClaimVerdict via Pick — strips internal fields
 * (reasonCode, confidence, preconditionsMissing) to keep the
 * external contract simple and stable.
 */
export type PublicApiClaimVerdict = Pick<ClaimVerdict, 'claim'> & {
  /** Verdict status, or `pending` when browser verification hasn't run yet. */
  status: ClaimStatus | 'pending';
  /** Evidence summary supporting the verdict — null when still pending. */
  evidence: string | null;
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
  /** CA check result — null when status is `not_scanned`. */
  caStatus: SprintCheckStatus | null;
  /** Twitter/X social link check — null when status is `not_scanned`. */
  socialsStatus: SprintCheckStatus | null;
  /** Whether the site was unreachable — null when status is `not_scanned`. */
  siteUnreachable: boolean | null;
}

/**
 * Top-level response from `GET /api/v1/tokens/:address`.
 * Derives token identity fields from the domain Token type.
 * Always includes both `fullScanResult` and `quickScanResult` sections with
 * explicit status fields, so consumers never have to guess what's available.
 */
export type PublicApiResponse = Pick<Token, 'address' | 'name' | 'symbol'> & {
  /** Token image URL from DexScreener/pump.fun — null if not available. */
  image: string | null;
  /** Full scan verification section — claims + verdicts. */
  fullScanResult: PublicApiFullScanResult;
  /** Quick scan (sprinter) section — CA + socials checks. */
  quickScanResult: PublicApiQuickScanResult;
};
