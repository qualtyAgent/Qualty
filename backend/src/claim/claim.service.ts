import { Injectable } from '@nestjs/common';

import { ExtractedClaim } from '../types/claim';
import { ClaimVerdict, STICKY_VERIFIED_TOKEN_ADDRESS } from '../types/verification';
import { toClaimVerdict, toExtractedClaim } from './claim.converters';
import { ClaimRepository } from './claim.repository';
import { ClaimVerdictRepository } from './claim-verdict.repository';

/**
 * Claim persistence and verdict aggregation.
 *
 * Provides building blocks for the verification pipeline:
 *   1. {@link findByToken} / {@link saveForToken} — claim CRUD on the token
 *   2. {@link findBestVerdicts} — best historical verdict per claim
 *   3. {@link saveVerdicts} — saves browser agent verdicts for a verification run
 */
@Injectable()
export class ClaimService {
  constructor(
    private readonly claimRepository: ClaimRepository,
    private readonly claimVerdictRepository: ClaimVerdictRepository,
  ) {}

  /**
   * Finds all claims for a token address, ordered by position.
   * Returns an empty array if no claims have been extracted yet.
   */
  async findByToken(address: string): Promise<ExtractedClaim[]> {
    const rows = await this.claimRepository.findByTokenAddress(address);
    return rows.map(toExtractedClaim);
  }

  /**
   * Persists extracted claims for a token. Called after Stage 2 (claim extraction)
   * completes successfully. Claims belong to the token and are reused across
   * multiple verification runs.
   */
  async saveForToken(address: string, claims: ExtractedClaim[]): Promise<void> {
    await this.claimRepository.saveClaimsForToken(address, claims);
  }

  // ============================
  // Best-verdict aggregation
  // ============================

  /**
   * Returns the best historical verdict for each of a token's claims.
   *
   * Looks across *all* verification runs. For each claim, if any run
   * ever returned `verified`, that verdict wins — otherwise the most
   * recent verdict is used. This prevents a flaky re-run from hiding
   * a previously proven claim.
   */
  async findBestVerdicts(address: string): Promise<ClaimVerdict[]> {
    const allVerdicts = await this.claimVerdictRepository.findAllForToken(address);

    // Group by claim ID — the array is already ordered by id DESC (most recent first).
    const byClaim = Map.groupBy(allVerdicts, (v) => v.claimId);

    // Pick the best verdict per claim: verified wins, otherwise most recent.
    // Sort by claim position so verdict order matches the extracted claims panel.
    return [...byClaim.values()]
      .map((verdicts) => verdicts.find((v) => v.status === 'verified') ?? verdicts[0])
      .sort((a, b) => a.claim.position - b.claim.position)
      .map(toClaimVerdict)
      .filter((v): v is ClaimVerdict => v !== null);
  }

  /**
   * Applies "verified is sticky across runs" enrichment.
   *
   * For {@link STICKY_VERIFIED_TOKEN_ADDRESS}, replaces the given verdicts
   * with the best historical verdicts (where `verified` wins over later
   * flaky results). All other tokens return verdicts unchanged.
   */
  async enrichWithBestVerdicts(verdicts: ClaimVerdict[], address: string): Promise<ClaimVerdict[]> {
    if (address !== STICKY_VERIFIED_TOKEN_ADDRESS) return verdicts;

    const bestVerdicts = await this.findBestVerdicts(address);
    return bestVerdicts.length > 0 ? bestVerdicts : verdicts;
  }

  // ============================
  // Verdict persistence (on verification run)
  // ============================

  /**
   * Saves browser agent verdicts for a verification run.
   * Loads the token's claims from the DB, matches each verdict by claim text,
   * and creates ClaimVerdict rows linking verdicts to both the verification and claim.
   */
  async saveVerdicts(verificationId: number, tokenAddress: string, verdicts: ClaimVerdict[]): Promise<void> {
    const claims = await this.claimRepository.findByTokenAddress(tokenAddress);
    await this.claimVerdictRepository.saveVerdicts(verificationId, claims, verdicts);
  }
}
