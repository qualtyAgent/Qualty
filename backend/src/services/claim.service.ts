import { Injectable } from '@nestjs/common';

import { ClaimRepository } from '../infrastructure/persistence/repositories/claim.repository';
import { ClaimVerdictRepository } from '../infrastructure/persistence/repositories/claim-verdict.repository';
import { ExtractedClaim } from '../types/claim';
import { LogFn } from '../types/common';
import { TwitterAnalysisResult } from '../types/twitter';
import { ClaimVerdict } from '../types/verification';
import { TwitterAgentService } from './twitter-agent/twitter-agent.service';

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
  async extractClaims(twitterUrl: string, sendLog: LogFn): Promise<TwitterAnalysisResult | null> {
    return this.twitterAgentService.analyze(twitterUrl, sendLog);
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
    return entities.map((e) => ({ claim: e.claim, passCondition: e.passCondition }));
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
