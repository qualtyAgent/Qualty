import { SprintCheckStatus } from '../types/sprinter';
import { ClaimStatus } from '../types/verification';

// ====================================================================
// Public API response types — read-only cached verification results
// for external consumers. These are intentionally minimal: they expose
// only what a third party needs (symbol, image, verdicts, quick scan)
// and omit internal fields like reasonCode, confidence, cost, etc.
// ====================================================================

/**
 * Top-level response from `GET /api/v1/public/tokens/:address`.
 * Always includes both `verification` and `quickScan` sections with
 * explicit status fields, so consumers never have to guess what's available.
 */
export interface PublicApiTokenResponse {
  /** Solana token contract address. */
  address: string;
  /** Token ticker symbol (e.g. "BONK"). */
  symbol: string;
  /** Token image URL from DexScreener/pump.fun. */
  image?: string;
  /** Full scan verification section — claims + verdicts. */
  verification: PublicApiVerification;
  /** Quick scan (sprinter) section — CA + socials checks. */
  quickScan: PublicApiQuickScan;
}

/**
 * Full scan verification section.
 * - `completed` — all claims have been verified by the browser agent
 * - `pending` — claims extracted but not all verified yet
 * - `not_verified` — no scan has been run for this token
 */
export interface PublicApiVerification {
  /** Current state of the full scan for this token. */
  status: 'completed' | 'pending' | 'not_verified';
  /** Claim verdicts. Empty array when status is `not_verified`. */
  claims: PublicApiClaimVerdict[];
}

/**
 * A single claim verdict in the public API response.
 * Strips internal fields (reasonCode, confidence, preconditionsMissing)
 * to keep the external contract simple and stable.
 */
export interface PublicApiClaimVerdict {
  /** The claim text (e.g. "Integrates with Raydium for token swaps"). */
  claim: string;
  /** Verdict status, or `verifying` if browser verification hasn't run yet. */
  status: ClaimStatus | 'verifying';
  /** Evidence summary supporting the verdict — absent when still verifying. */
  evidence?: string;
}

/**
 * Quick scan (sprinter) section.
 * - `completed` — a sprint has been run and results are cached
 * - `not_scanned` — no quick scan has been run for this token
 */
export interface PublicApiQuickScan {
  /** Current state of the quick scan for this token. */
  status: 'completed' | 'not_scanned';
  /** CA check result — only present when status is `completed`. */
  caStatus?: SprintCheckStatus;
  /** Twitter/X social link check — only present when status is `completed`. */
  socialsStatus?: SprintCheckStatus;
  /** Whether the site was unreachable — only present when status is `completed`. */
  siteUnreachable?: boolean;
}
