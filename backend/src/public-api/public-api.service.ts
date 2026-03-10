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
import { SprintResult } from '../types/sprinter';
import { ClaimVerdict } from '../types/verification';
import { VerificationService } from '../verification/verification.service';
import {
  PublicApiClaimVerdict,
  PublicApiQuickScan,
  PublicApiTokenResponse,
  PublicApiVerification,
} from './public-api.types';

/**
 * Token address that has "verified is sticky across runs" behavior enabled.
 * Matches the same constant in VerificationPipelineService.
 */
const STICKY_VERIFIED_TOKEN_ADDRESS = '7akWM6p1RjNELPkRyypr1wzGrrinqsbqdfNP2Zytpump';

@Injectable()
export class PublicApiService {
  constructor(
    private readonly tokenService: TokenService,
    private readonly claimService: ClaimService,
    private readonly verificationService: VerificationService,
    private readonly sprinterService: SprinterService,
  ) {}

  /**
   * Assembles a complete public API response for a token address.
   * Returns null if the token has never been scanned (not in DB at all).
   *
   * Checks each data layer independently:
   *   1. Token metadata (required — 404 without this)
   *   2. Extracted claims + verification verdicts → builds `verification` section
   *   3. Sprint result → builds `quickScan` section
   */
  async getTokenData(address: string): Promise<PublicApiTokenResponse | null> {
    // 1. Token must exist — if not, the token has never been scanned
    const token = await this.tokenService.findCached(address);
    if (!token) return null;

    // 2. Build the verification section from claims + verdicts
    const verification = await this.buildVerificationSection(address);

    // 3. Build the quick scan section from sprint results
    const sprintResult = await this.sprinterService.findCached(address);
    const quickScan = this.buildQuickScanSection(sprintResult);

    return {
      address: token.address,
      symbol: token.symbol,
      image: token.image,
      verification,
      quickScan,
    };
  }

  // ====================================================================
  // Private helpers
  // ====================================================================

  /**
   * Builds the `verification` section of the public API response.
   *
   * Three states:
   *   - No claims extracted → `not_verified` with empty claims array
   *   - Claims extracted but not all verified → `pending` with `verifying` status on each claim
   *   - All claims verified → `completed` with full verdicts (enriched with best historical verdicts)
   */
  private async buildVerificationSection(address: string): Promise<PublicApiVerification> {
    // Check if any claims have been extracted for this token
    const extractedClaims = await this.claimService.findByToken(address);

    // No claims at all → nothing has been extracted yet
    if (extractedClaims.length === 0) {
      return { status: 'not_verified', claims: [] };
    }

    // Check the latest non-failed verification run
    const latestVerification = await this.verificationService.findLatestNonFailed(address);

    // Claims exist but no verification run → pending (still verifying)
    if (!latestVerification || !latestVerification.allClaimsVerified) {
      return {
        status: 'pending',
        claims: this.mapUnverifiedClaims(extractedClaims),
      };
    }

    // All claims verified → completed with verdicts
    const verificationResult = latestVerification.toVerificationResult()!;

    // Enrich with best historical verdicts for the sticky token
    const enrichedResult = await this.enrichWithBestVerdicts(verificationResult.verdicts, address);

    return {
      status: 'completed',
      claims: this.mapVerifiedClaims(enrichedResult),
    };
  }

  /**
   * Maps extracted claims to public API format when no verdicts exist yet.
   * Each claim gets `status: 'verifying'` to signal it's pending verification.
   */
  private mapUnverifiedClaims(claims: ExtractedClaim[]): PublicApiClaimVerdict[] {
    return claims.map((c) => ({
      claim: c.claim,
      status: 'verifying' as const,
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
      // Only include evidence when it exists
      ...(v.evidence ? { evidence: v.evidence } : {}),
    }));
  }

  /**
   * Applies "verified is sticky across runs" enrichment for the special token.
   * Same logic as VerificationPipelineService.enrichWithBestVerdicts() —
   * duplicated here to avoid coupling to the pipeline module.
   */
  private async enrichWithBestVerdicts(verdicts: ClaimVerdict[], address: string): Promise<ClaimVerdict[]> {
    if (address !== STICKY_VERIFIED_TOKEN_ADDRESS) return verdicts;

    const bestVerdicts = await this.claimService.findBestVerdicts(address);
    return bestVerdicts.length > 0 ? bestVerdicts : verdicts;
  }

  /**
   * Builds the `quickScan` section from a cached sprint result.
   * Returns `not_scanned` if no sprint has been run, otherwise extracts
   * the CA and socials check statuses from the sprint checks array.
   */
  private buildQuickScanSection(sprintResult: SprintResult | null): PublicApiQuickScan {
    if (!sprintResult) {
      return { status: 'not_scanned' };
    }

    // Extract individual check statuses from the checks array.
    // Each check has a `type` field ('ca' or 'social_twitter') and a `status` field.
    const caCheck = sprintResult.checks.find((c) => c.type === 'ca');
    const socialsCheck = sprintResult.checks.find((c) => c.type === 'social_twitter');

    return {
      status: 'completed',
      caStatus: caCheck?.status,
      socialsStatus: socialsCheck?.status,
      siteUnreachable: sprintResult.siteUnreachable,
    };
  }
}
