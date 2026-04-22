/**
 * @module public-api/public-api.types
 *
 * Version-agnostic domain types returned by PublicApiService.
 * The service assembles raw domain data into these types — versioned
 * controllers and DTOs handle shaping them into API responses.
 */

import { ExtractedClaim } from '../types/claim';
import { SprintCheckResult } from '../types/sprinter';
import { Token } from '../types/token';
import { ClaimVerdict } from '../types/verification';

/** Full scan state — discriminated union on `status`. */
export type FullScanData =
  | { status: 'not_verified' }
  | { status: 'extracting' }
  | { status: 'no_claims' }
  | { status: 'no_twitter' }
  | { status: 'pending'; claims: ExtractedClaim[] }
  | { status: 'completed'; verdicts: ClaimVerdict[] };

/** Quick scan state — discriminated union on `status`. */
export type QuickScanData =
  | { status: 'not_scanned' }
  | { status: 'completed'; checks: SprintCheckResult[]; siteUnreachable: boolean };

/** Version-agnostic token scan data assembled from domain services. */
export interface TokenScanData {
  token: Token;
  fullScan: FullScanData;
  quickScan: QuickScanData;
}
