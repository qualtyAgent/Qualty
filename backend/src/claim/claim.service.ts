import { Injectable } from '@nestjs/common';

import { TwitterAgentService } from '../twitter-agent';
import { ExtractedClaim } from '../types/claim';
import { TwitterAnalysisResult } from '../types/twitter';
import { ClaimVerdict } from '../types/verification';
import { ClaimRepository } from './claim.repository';
import { ClaimVerdictRepository } from './claim-verdict.repository';

/**
 * Claim extraction and verdict persistence.
 *
 * Provides building blocks for the verification pipeline:
 *   1. {@link extractClaims} — runs Twitter analysis via SocialData + LLM
 *   2. {@link findByToken} / {@link saveForToken} — claim CRUD on the token
 *   3. {@link saveVerdicts} — saves browser agent verdicts for a verification run
 */
@Injectable()
export class ClaimService {
  constructor(
    private readonly twitterAgentService: TwitterAgentService,
    private readonly claimRepository: ClaimRepository,
    private readonly claimVerdictRepository: ClaimVerdictRepository,
  ) {}

  // ============================
  // Extraction
  // ============================

  /**
   * Runs Twitter analysis to extract utility claims from a token's X account.
   * Delegates to the Twitter agent (SocialData profile/tweet fetch + LLM).
   * Returns null if the account has no analyzable content or the API key is missing.
   */
  async extractClaims(twitterUrl: string): Promise<TwitterAnalysisResult | null> {
    return this.twitterAgentService.analyze(twitterUrl);
  }

  // ============================
  // Claim persistence (on token)
  // ============================

  /**
   * Finds all claims for a token address, ordered by position.
   * Returns an empty array if no claims have been extracted yet.
   */
  async findByToken(address: string): Promise<ExtractedClaim[]> {
    const entities = await this.claimRepository.findByTokenAddress(address);
    return entities.map((e) => ({
      claim: e.claim,
      passCondition: e.passCondition,
      // Include platform when present (null → undefined for the optional field)
      ...(e.platform ? { platform: e.platform as ExtractedClaim['platform'] } : {}),
    }));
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
