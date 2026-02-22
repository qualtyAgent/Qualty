import { Injectable } from '@nestjs/common';

import { LogFn } from '../types/common';
import { CacheStatus, VerificationPipelineResult } from '../types/verification-pipeline';
import { runDomainCheck } from '../utils/domain';
import { ClaimService } from './claim.service';
import { TokenService } from './token.service';
import { TokenMetadataService } from './token-metadata.service';
import { VerificationService } from './verification.service';

// ====================================================================
// VerificationPipelineService — cache-aware scan orchestrator.
//
// Checks the DB at each pipeline stage and only runs what's missing:
//   Stage 1: Token metadata  → DexScreener / pump.fun → tokens table
//   Stage 2: Claim extraction → SocialData + Claude Sonnet → claims table
//   Stage 3: Browser verification → Playwright + Claude → claim verdicts
//
// The `force` flag bypasses all cache checks and reruns from scratch.
// Each stage's results are persisted so subsequent scans are faster.
// ====================================================================

@Injectable()
export class VerificationPipelineService {
  constructor(
    private readonly tokenService: TokenService,
    private readonly tokenMetadataService: TokenMetadataService,
    private readonly claimService: ClaimService,
    private readonly verificationService: VerificationService,
  ) {}

  /**
   * Runs the full verification pipeline for a token address.
   * Checks the DB cache at each stage and skips stages with cached results.
   * Progress updates are streamed to the frontend via the `sendLog` callback.
   */
  async run(address: string, force: boolean, sendLog: LogFn): Promise<VerificationPipelineResult> {
    let cacheStatus: CacheStatus = 'fresh';

    // ============================
    // Stage 1: Token metadata
    // ============================

    let token = force ? null : await this.tokenService.findCached(address);

    if (token) {
      sendLog(`Token found in cache: ${token.name} ($${token.symbol})`);
      cacheStatus = 'token_cached';
    } else {
      sendLog('Fetching token metadata...');
      token = await this.tokenMetadataService.fetchToken(address);

      if (!token) {
        return {
          domainCheckResult: null,
          twitterResult: null,
          verificationResult: null,
          cacheStatus: 'fresh',
          error: 'Token not found on DexScreener or pump.fun',
        };
      }

      sendLog(`Found: ${token.name} ($${token.symbol})`);
      await this.tokenService.save(token);
    }

    // ============================
    // Domain check (pure function, always runs)
    // ============================

    const domainCheckResult = token.website ? runDomainCheck(token.website) : null;
    if (domainCheckResult) {
      sendLog(`Domain check: ${domainCheckResult.passed ? domainCheckResult.domainType : domainCheckResult.reason}`);
    } else {
      sendLog('No website linked — skipping domain check');
    }

    // Early exit if no twitter linked — can't extract or verify claims
    if (!token.twitter) {
      sendLog('No X/Twitter linked — skipping claim extraction');
      return {
        tokenResult: token,
        domainCheckResult,
        twitterResult: null,
        verificationResult: null,
        cacheStatus,
      };
    }

    // ============================
    // Stage 2: Claim extraction
    // ============================

    // Check for existing verification with claims (skipped on force rescan)
    const existingVerification = force ? null : await this.verificationService.findLatest(address);
    const hasClaims = existingVerification && existingVerification.claims.length > 0;

    let verificationId: number;
    let twitterResult = null;

    if (hasClaims) {
      sendLog(`Found ${existingVerification.claims.length} cached claim(s)`);
      verificationId = existingVerification.id;
      cacheStatus = 'claims_cached';

      // Reconstruct twitter result from cached profile data
      const cachedProfile = await this.tokenService.getTwitterProfile(address);
      if (cachedProfile) {
        twitterResult = {
          profile: cachedProfile,
          claims: existingVerification.claims.map((c) => ({
            claim: c.claim,
            passCondition: c.passCondition,
          })),
        };
      }
    } else {
      // Run fresh claim extraction via Twitter agent
      sendLog('Extracting claims from X/Twitter...');
      twitterResult = await this.claimService.extractClaims(token.twitter, sendLog);

      if (!twitterResult || twitterResult.claims.length === 0) {
        sendLog('No claims extracted');
        return {
          tokenResult: token,
          domainCheckResult,
          twitterResult,
          verificationResult: null,
          cacheStatus,
        };
      }

      // Persist twitter profile + create verification with claims
      await this.tokenService.updateTwitterProfile(address, twitterResult.profile);

      const verification = await this.verificationService.createWithClaims({
        address,
        tweetsUsed: twitterResult.tweetsUsed,
        cost: twitterResult.cost,
        claims: twitterResult.claims,
      });
      verificationId = verification.id;

      sendLog(`Extracted ${twitterResult.claims.length} claim(s)`);
    }

    // ============================
    // Stage 3: Browser verification
    // ============================

    // Check if all claims already have verdicts (skipped on force rescan
    // because existingVerification is null when force=true)
    if (!force && existingVerification?.allClaimsVerified) {
      sendLog('All claims already verified (cached)');
      return {
        tokenResult: token,
        domainCheckResult,
        twitterResult,
        verificationResult: existingVerification.toVerificationResult(),
        cacheStatus: 'full_cache',
      };
    }

    // Need a website URL to verify claims against
    if (!token.website) {
      sendLog('No website to verify claims against — skipping browser verification');
      return {
        tokenResult: token,
        domainCheckResult,
        twitterResult,
        verificationResult: null,
        cacheStatus,
      };
    }

    // Build the claims array from whichever source we have
    const claims =
      twitterResult?.claims ??
      existingVerification!.claims.map((c) => ({
        claim: c.claim,
        passCondition: c.passCondition,
      }));

    sendLog(`Verifying ${claims.length} claim(s) against ${token.website}...`);
    const verificationResult = await this.verificationService.verify(token.website, claims);

    // Persist browser agent results (metadata + per-claim verdicts)
    await this.verificationService.saveResults(verificationId!, verificationResult);

    const { metadata } = verificationResult;
    const summary =
      `Done: ${verificationResult.verdicts.length} claims in ${metadata.stepsUsed} steps ` +
      `(${(metadata.totalTimeMs / 1000).toFixed(1)}s, $${(metadata.apiCost || 0).toFixed(4)})`;
    sendLog(summary);

    return {
      tokenResult: token,
      domainCheckResult,
      twitterResult,
      verificationResult,
      cacheStatus,
    };
  }
}
