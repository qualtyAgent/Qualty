import { Injectable } from '@nestjs/common';

import { ClaimRepository } from '../infrastructure/persistence/repositories/claim.repository';
import { LogFn } from '../types/common';
import { TwitterAnalysisResult } from '../types/twitter';
import { ClaimVerdict } from '../types/verification';
import { TwitterAgentService } from './twitter-agent/twitter-agent.service';

// ====================================================================
// ClaimService — claim extraction and verdict persistence.
//
// Provides two building blocks for the verification pipeline:
//   1. extractClaims()  — runs Twitter analysis via SocialData + Sonnet
//   2. saveVerdicts()   — saves browser agent verdicts onto existing claims
// ====================================================================

@Injectable()
export class ClaimService {
  constructor(
    private readonly twitterAgentService: TwitterAgentService,
    private readonly claimsRepository: ClaimRepository,
  ) {}

  // ============================
  // Extraction
  // ============================

  /**
   * Runs Twitter analysis to extract utility claims from a token's X account.
   * Delegates to the Twitter agent (SocialData profile/tweet fetch + Claude Sonnet).
   * Returns null if the account has no analyzable content or the API key is missing.
   */
  async extractClaims(twitterUrl: string, sendLog: LogFn): Promise<TwitterAnalysisResult | null> {
    return this.twitterAgentService.analyze(twitterUrl, sendLog);
  }

  // ============================
  // Persistence
  // ============================

  /**
   * Updates claim rows with browser agent verdicts.
   * Matches each verdict to its claim row by claim text, then writes
   * the status, evidence, reasonCode, and confidence fields.
   */
  async saveVerdicts(verificationId: number, verdicts: ClaimVerdict[]): Promise<void> {
    await this.claimsRepository.updateClaimVerdicts(verificationId, verdicts);
  }
}
