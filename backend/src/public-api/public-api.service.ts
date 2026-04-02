/**
 * @module public-api/public-api.service
 *
 * Read-only service that assembles cached scan data for the public API.
 * Never triggers scans — only returns what's already in the database.
 * Returns version-agnostic domain data — versioned controllers and DTOs
 * handle shaping it into API responses.
 */

import { Injectable } from '@nestjs/common';

import { ClaimService } from '../claim/claim.service';
import { SprinterService } from '../sprinter/sprinter.service';
import { TokenService } from '../token/token.service';
import { ExtractionStatus } from '../types/token';
import { VerificationService } from '../verification/verification.service';
import { FullScanData, QuickScanData, TokenScanData } from './public-api.types';

@Injectable()
export class PublicApiService {
  constructor(
    private readonly tokenService: TokenService,
    private readonly claimService: ClaimService,
    private readonly verificationService: VerificationService,
    private readonly sprinterService: SprinterService,
  ) {}

  /**
   * Builds the full scan section from domain services.
   *
   * Five states:
   *   - Token has no X/Twitter account → `no_twitter`
   *   - Token scanned but no verifiable claims found → `no_claims`
   *   - Extraction hasn't run yet → `not_verified`
   *   - Claims extracted but not all verified → `pending` with raw claims
   *   - All claims verified → `completed` with enriched verdicts
   */
  private async buildFullScan(address: string, extractionStatus: ExtractionStatus | null): Promise<FullScanData> {
    const extractedClaims = await this.claimService.findByToken(address);

    if (extractedClaims.length === 0) {
      if (extractionStatus === ExtractionStatus.NoTwitter) return { status: 'no_twitter' };
      if (extractionStatus === ExtractionStatus.NoClaims) return { status: 'no_claims' };
      return { status: 'not_verified' };
    }

    const verdicts = await this.verificationService.getVerifiedVerdicts(address);
    if (!verdicts) return { status: 'pending', claims: extractedClaims };

    const enrichedVerdicts = await this.claimService.enrichWithBestVerdicts(verdicts, address);
    return { status: 'completed', verdicts: enrichedVerdicts };
  }

  /**
   * Builds the quick scan section by looking up cached sprint data.
   * Returns raw sprint check results for the DTOs to shape.
   */
  private async buildQuickScan(address: string): Promise<QuickScanData> {
    const sprintResult = await this.sprinterService.findCached(address);
    if (!sprintResult) return { status: 'not_scanned' };

    return {
      status: 'completed',
      checks: sprintResult.checks,
      siteUnreachable: sprintResult.siteUnreachable,
    };
  }

  /**
   * Assembles version-agnostic token scan data for a given address.
   * Returns null if the token has never been scanned (not in DB at all).
   */
  async getTokenData(address: string): Promise<TokenScanData | null> {
    const token = await this.tokenService.findCached(address);
    if (!token) return null;

    const [fullScan, quickScan] = await Promise.all([
      this.buildFullScan(address, token.extractionStatus),
      this.buildQuickScan(address),
    ]);

    return { token, fullScan, quickScan };
  }
}
