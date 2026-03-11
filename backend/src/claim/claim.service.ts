import { Injectable } from '@nestjs/common';

import { ExtractedClaim } from '../types/claim';
import { ClaimVerdict, STICKY_VERIFIED_TOKEN_ADDRESS } from '../types/verification';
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
    const entities = await this.claimRepository.findByTokenAddress(address);
    return entities.map((e) => e.toExtractedClaim());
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

    // Group verdicts by claim ID — the array is already ordered by id DESC
    // (most recent first) from the repository query.
    const byClaim = new Map<number, typeof allVerdicts>();
    for (const v of allVerdicts) {
      const claimId = v.claim.id;
      let group = byClaim.get(claimId);
      if (!group) {
        group = [];
        byClaim.set(claimId, group);
      }
      group.push(v);
    }

    // Pick the best verdict per claim: verified wins, otherwise most recent.
    // Collect picks with their claim position so we can sort before converting.
    const picks: { entity: (typeof allVerdicts)[0]; position: number }[] = [];
    for (const [, verdicts] of byClaim) {
      const verified = verdicts.find((v) => v.status === 'verified');
      const pick = verified ?? verdicts[0];
      picks.push({ entity: pick, position: pick.claim.position });
    }

    // Sort by original claim position so verdict order matches the extracted claims panel.
    picks.sort((a, b) => a.position - b.position);

    const best: ClaimVerdict[] = [];
    for (const { entity } of picks) {
      const converted = entity.toClaimVerdict();
      if (converted) best.push(converted);
    }

    return best;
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
