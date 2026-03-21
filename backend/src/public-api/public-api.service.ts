/**
 * @module public-api/public-api.service
 *
 * Read-only service that assembles cached scan data for the public API.
 * Never triggers scans — only returns what's already in the database.
 * Orchestrates lookups across TokenService, ClaimService,
 * VerificationService, and SprinterService.
 */

import { Injectable } from '@nestjs/common';

import { ClaimService } from '../claim/claim.service';
import { SprinterService } from '../sprinter/sprinter.service';
import { TokenService } from '../token/token.service';
import { ExtractedClaim } from '../types/claim';
import { ClaimVerdict } from '../types/verification';
import { VerificationService } from '../verification/verification.service';
import {
  PublicApiClaimVerdict,
  PublicApiFullScanResult,
  PublicApiQuickScanResult,
  PublicApiResponse,
} from './public-api.types';

@Injectable()
export class PublicApiService {
  constructor(
    private readonly tokenService: TokenService,
    private readonly claimService: ClaimService,
    private readonly verificationService: VerificationService,
    private readonly sprinterService: SprinterService,
  ) {}

  /**
   * Maps extracted claims to public API format when no verdicts exist yet.
   * Each claim gets `status: 'pending'` to signal it's awaiting verification.
   */
  private mapUnverifiedClaims(claims: ExtractedClaim[]): PublicApiClaimVerdict[] {
    return claims.map((c) => ({
      claim: c.claim,
      status: 'pending' as const,
      evidence: null,
    }));
  }

  /**
   * Maps verified claim verdicts to the public API format.
   * Strips internal fields (reasonCode, confidence, preconditionsMissing)
   * to keep the external contract stable.
   */
  private mapVerifiedClaims(verdicts: ClaimVerdict[]): PublicApiClaimVerdict[] {
    return verdicts.map((v) => ({
      claim: v.claim,
      status: v.status,
      evidence: v.evidence ?? null,
    }));
  }

  /**
   * Builds the `fullScanResult` section of the public API response.
   *
   * Three states:
   *   - No claims extracted → `not_verified` with empty claims array
   *   - Claims extracted but not all verified → `pending` with `pending` status on each claim
   *   - All claims verified → `completed` with full verdicts (enriched with best historical verdicts)
   */
  private async buildFullScanResult(address: string): Promise<PublicApiFullScanResult> {
    // Check if any claims have been extracted for this token
    const extractedClaims = await this.claimService.findByToken(address);

    // No claims at all → nothing has been extracted yet
    if (extractedClaims.length === 0) return { status: 'not_verified', claims: [] };

    // Check if all claims have been verified via the shared lookup
    const verdicts = await this.verificationService.getVerifiedVerdicts(address);

    // Claims exist but not all verified → pending (still verifying)
    if (!verdicts) return { status: 'pending', claims: this.mapUnverifiedClaims(extractedClaims) };

    // All claims verified → completed with enriched verdicts
    const enrichedVerdicts = await this.claimService.enrichWithBestVerdicts(verdicts, address);

    return {
      status: 'completed',
      claims: this.mapVerifiedClaims(enrichedVerdicts),
    };
  }

  /**
   * Builds the `quickScanResult` section by looking up cached sprint data.
   * Returns `not_scanned` if no sprint has been run, otherwise extracts
   * the CA and socials check statuses from the sprint checks array.
   */
  private async buildQuickScanResult(address: string): Promise<PublicApiQuickScanResult> {
    const sprintResult = await this.sprinterService.findCached(address);
    if (!sprintResult) return { status: 'not_scanned', caStatus: null, socialsStatus: null, siteUnreachable: null };

    // Extract individual check statuses from the checks array.
    // Each check has a `type` field ('ca' or 'social_twitter') and a `status` field.
    const caCheck = sprintResult.checks.find((c) => c.type === 'ca');
    const socialsCheck = sprintResult.checks.find((c) => c.type === 'social_twitter');

    return {
      status: 'completed',
      caStatus: caCheck?.status ?? null,
      socialsStatus: socialsCheck?.status ?? null,
      siteUnreachable: sprintResult.siteUnreachable,
    };
  }

  /**
   * Assembles a complete public API response for a token address.
   * Returns null if the token has never been scanned (not in DB at all).
   *
   * Checks each data layer independently:
   *   1. Token metadata (required — 404 without this)
   *   2. Full scan + quick scan sections (built in parallel)
   */
  async getTokenData(address: string): Promise<PublicApiResponse | null> {
    // 1. Token must exist — if not, the token has never been scanned
    const token = await this.tokenService.findCached(address);
    if (!token) return null;

    // 2. Build both scan sections in parallel
    const [fullScanResult, quickScanResult] = await Promise.all([
      this.buildFullScanResult(address),
      this.buildQuickScanResult(address),
    ]);

    return {
      address: token.address,
      name: token.name,
      symbol: token.symbol,
      image: token.image ?? null,
      fullScanResult,
      quickScanResult,
    };
  }
}
