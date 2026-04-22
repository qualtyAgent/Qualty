/**
 * Response shape for `GET /api/v2/public/tokens/:address`.
 *
 * Duplicated here (rather than imported from `backend/`) so the extension can be
 * built and published independently. Keep this file in sync with
 * `backend/src/public-api/v2/v2.dto.ts` when the public API evolves.
 */

/** Matches `ClaimStatus` in `backend/src/types/verification.ts`, plus "pending". */
export type ClaimStatus = "verified" | "larp" | "broken" | "untestable" | "inconclusive" | "site_not_functioning";
export type ClaimVerdictStatus = ClaimStatus | "pending";

export interface ClaimVerdict {
  claim: string;
  status: ClaimVerdictStatus;
  evidence: string | null;
}

export type FullScanStatus = "completed" | "pending" | "extracting" | "no_claims" | "no_twitter" | "not_verified";

export interface FullScanResult {
  status: FullScanStatus;
  claims: ClaimVerdict[];
}

export interface QuickScanResult {
  status: "completed" | "not_scanned";
  caMatch: boolean | null;
  socialsMatch: boolean | null;
  siteUnreachable: boolean | null;
}

export interface TokenScanResponse {
  address: string;
  name: string;
  symbol: string;
  image: string | null;
  twitter: string | null;
  website: string | null;
  dexUrl: string | null;
  fullScanResult: FullScanResult;
  quickScanResult: QuickScanResult;
}

/**
 * Messages exchanged between content scripts and the background service worker.
 *
 * Everything goes through `chrome.runtime.sendMessage` so the background worker
 * is the single source of truth for cache state and outbound API calls.
 */
export interface ScanMessage {
  type: "scan";
  address: string;
  /** Bypass the background worker's 30s cache and fetch fresh from the API.
   *  Used when the content script refreshes on hover — users hovering implies
   *  they want the current status, so stale cache would mask state changes
   *  (e.g. `not_verified` → `pending` after they kick off a scan). */
  force?: boolean;
}

export type ScanResult =
  | { ok: true; data: TokenScanResponse }
  | { ok: true; notScanned: true }
  | { ok: false; status: number; error: string };
