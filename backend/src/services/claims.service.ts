import { Injectable } from '@nestjs/common';
// performance — high-resolution timer from Node.js perf_hooks module.
// Used to capture start/end timestamps around each pipeline stage so we can
// emit a consolidated end summary with per-stage durations (Phase 13: VALD-02).
import { performance } from 'perf_hooks';

import { ClaimsRepository } from '../infrastructure/persistence/repositories/claims.repository';
import { TokenRepository } from '../infrastructure/persistence/repositories/token.repository';
import { LogFn } from '../types/common';
import { Token } from '../types/token';
import { TwitterAnalysis } from '../types/twitter';
import { runTier1, Tier1Result } from '../utils/domain';
// withTiming — centralized async timing wrapper (Phase 10 instrumentation).
// Wraps each pipeline stage to log duration to console ("[Timing] name: 420ms")
// and optionally to the SSE stream ("Label (420ms)") for inline progress.
import { withTiming } from '../utils/timing';
import { extractDisplayHandle, isTwitterUrl } from '../utils/twitter';
import { TokenMetadataService } from './token-metadata.service';
import { TwitterAgentService } from './twitter-agent/twitter-agent.service';

interface ClaimsExtractionResult {
  token?: Token;
  tier1: Tier1Result | null;
  twitter: TwitterAnalysis | null;
  error?: string;
}

@Injectable()
export class ClaimsService {
  constructor(
    private readonly tokenMetadataService: TokenMetadataService,
    private readonly twitterAgentService: TwitterAgentService,
    private readonly tokenRepository: TokenRepository,
    private readonly claimsRepository: ClaimsRepository,
  ) {}

  private async persistClaimsExtraction(
    twitterUrl: string | null | undefined,
    analysis: TwitterAnalysis | null,
    sendLog: LogFn,
    token: Token,
  ): Promise<void> {
    if (!analysis) return;

    try {
      await this.tokenRepository.saveTokenExtraction({
        twitterUrl,
        analysis,
        token: {
          address: token.address,
          website: token.website,
          name: token.name,
          symbol: token.symbol,
        },
      });
      await this.claimsRepository.replaceTokenClaims({
        tokenAddress: token.address,
        claims: analysis.claims,
      });
      sendLog('Stored Twitter check in DB');
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[DB] Failed to persist Twitter check: ${message}`);
      sendLog('Warning: failed to store Twitter check in DB');
    }
  }

  async extractClaims(address: string, sendLog: LogFn): Promise<ClaimsExtractionResult> {
    // ---- Pipeline start timestamp (Phase 13: VALD-02) ----
    // Captured at the very top so we can compute total pipeline time across all paths.
    const pipelineStart = performance.now();

    if (isTwitterUrl(address)) {
      const handle = extractDisplayHandle(address);
      sendLog(`Detected X link — extracting claims for ${handle}`);

      // Wrap claim extraction in withTiming to measure how long the Twitter
      // analysis takes for the direct X link path. Console logs: "[Timing] claim_extraction: 1.2s"
      // SSE stream shows: "Claims extracted (1.2s)" inline with progress.
      // Also capture bookend timing for the end summary (Phase 13: VALD-02).
      const claimExtractionStart = performance.now();
      const twitterAnalysis = await withTiming(
        'claim_extraction',
        async () => this.twitterAgentService.analyze(address, sendLog),
        { sendLog, sseLabel: 'Claims extracted' },
      );
      const claimExtractionMs = Math.round(performance.now() - claimExtractionStart);

      const twitterUrl = address.startsWith('http') ? address : `https://x.com/${handle.replace('@', '')}`;
      const stubToken: Token = {
        address: handle,
        name: handle,
        symbol: handle.replace('@', ''),
        image: '',
        website: '',
        websites: [],
        twitter: twitterUrl,
        telegram: '',
        marketCap: 0,
        liquidity: 0,
        dexUrl: '',
      };

      sendLog('No token CA available — skipping DB persistence');

      // ---- Timing end summary for X link path (Phase 13: VALD-02) ----
      // Only claim_extraction runs on the X link path — token_fetch and domain_check
      // are skipped because we have a direct Twitter URL, not a token address.
      sendLog('Token fetch: skipped');
      sendLog('Domain check: skipped');
      const claimFormatted =
        claimExtractionMs >= 1000 ? `${(claimExtractionMs / 1000).toFixed(1)}s` : `${claimExtractionMs}ms`;
      sendLog(`Claim extraction: ${claimFormatted}`);
      const totalMs = Math.round(performance.now() - pipelineStart);
      const totalFormatted = totalMs >= 1000 ? `${(totalMs / 1000).toFixed(1)}s` : `${totalMs}ms`;
      sendLog(`Total: ${totalFormatted}`);

      sendLog('Done!');
      return {
        token: stubToken,
        tier1: null,
        twitter: twitterAnalysis,
      };
    }

    // ---- Per-stage duration accumulator (Phase 13: VALD-02) ----
    // Tracks how long each pipeline stage took so we can emit a consolidated end
    // summary before the final "Done!" message. A value of -1 means "skipped".
    const stageTimes: Record<string, number> = {};

    // "Starting" message goes BEFORE the withTiming wrapper — it's a progress indicator,
    // not a "completed" message. The withTiming sseLabel adds the "completed + duration" message.
    sendLog('Fetching token from DexScreener...');

    // ---- Bookend timing around token_fetch (Phase 13: VALD-02) ----
    // Capture start/end around the withTiming call so we can report duration in the end summary.
    const tokenFetchStart = performance.now();

    // Wrap the entire token fetch + pump.fun fallback logic in withTiming('token_fetch').
    // This measures the combined time for DexScreener lookup + optional pump.fun enrichment.
    // Console logs: "[Timing] token_fetch: 420ms" | SSE: "Token fetched (420ms)"
    const token = await withTiming(
      'token_fetch',
      async () => {
        // Try DexScreener first (primary data source for Solana tokens)
        let result = await this.tokenMetadataService.fetchFromDexScreener(address);

        if (!result) {
          // DexScreener miss — try pump.fun as fallback
          sendLog('Not on DexScreener — trying pump.fun...');
          result = await this.tokenMetadataService.fetchFromPumpFun(address);
          if (result) {
            sendLog(`Found on pump.fun: ${result.name} ($${result.symbol})`);
          }
        } else if (!result.twitter || !result.website) {
          // DexScreener hit but missing social links — enrich from pump.fun
          const pumpData = await this.tokenMetadataService.fetchFromPumpFun(address);
          if (pumpData) {
            if (!result.twitter && pumpData.twitter) {
              result.twitter = pumpData.twitter;
              sendLog(`Enriched from pump.fun: found twitter @${pumpData.twitter.split('/').pop()}`);
            }

            if (!result.website && pumpData.website) {
              result.website = pumpData.website;
              result.websites = [{ url: pumpData.website, label: 'Website' }];
              sendLog(`Enriched from pump.fun: found website ${pumpData.website}`);
            }
          }
        }

        // Return the token (or null if not found on any source)
        return result;
      },
      { sendLog, sseLabel: 'Token fetched' },
    );

    // Record how long the token fetch stage took (bookend pattern)
    stageTimes['token_fetch'] = Math.round(performance.now() - tokenFetchStart);

    // If neither DexScreener nor pump.fun found the token, return early
    if (!token) {
      return {
        tier1: null,
        twitter: null,
        error: 'Token not found',
      };
    }

    if (token.dexUrl) {
      sendLog(`Found: ${token.name} ($${token.symbol})`);
    }

    // ---- Bookend timing around domain_check (Phase 13: VALD-02) ----
    const domainCheckStart = performance.now();

    // Wrap domain classification in withTiming('domain_check').
    // runTier1 is synchronous but we still measure it for a complete pipeline profile.
    // Console logs: "[Timing] domain_check: 2ms" | SSE: "Domain checked (2ms)"
    const tier1 = token.website
      ? await withTiming('domain_check', async () => runTier1(token.website!), { sendLog, sseLabel: 'Domain checked' })
      : null;

    // Record domain_check duration, or -1 if skipped (no website linked)
    stageTimes['domain_check'] = token.website ? Math.round(performance.now() - domainCheckStart) : -1;

    if (tier1) {
      sendLog(`Domain check: ${tier1.passed ? tier1.domainType : tier1.reason}`);
    } else {
      sendLog('No website linked — skipping domain check');
    }

    // Wrap Twitter claim extraction in withTiming('claim_extraction').
    // This measures the SocialData API fetch + Claude Sonnet claim extraction pipeline.
    // Console logs: "[Timing] claim_extraction: 1.2s" | SSE: "Claims extracted (1.2s)"
    // The "No X/Twitter linked" branch stays outside — it skips extraction entirely.
    let twitterAnalysis = null;
    if (token.twitter) {
      // ---- Bookend timing around claim_extraction (Phase 13: VALD-02) ----
      const claimExtractionStart = performance.now();

      twitterAnalysis = await withTiming(
        'claim_extraction',
        async () => this.twitterAgentService.analyze(token.twitter!, sendLog),
        { sendLog, sseLabel: 'Claims extracted' },
      );

      // Record claim_extraction duration
      stageTimes['claim_extraction'] = Math.round(performance.now() - claimExtractionStart);

      await this.persistClaimsExtraction(token.twitter, twitterAnalysis, sendLog, token);
    } else {
      // No Twitter linked — mark claim extraction as skipped (-1 sentinel)
      stageTimes['claim_extraction'] = -1;
      sendLog('No X/Twitter linked — skipping claim extraction');
    }

    // ---- Timing end summary (Phase 13: VALD-02) ----
    // Emit per-stage durations as regular log entries in the SSE stream.
    // Uses the same format as browser verification end summary for consistency.
    // Each stage shows its duration (e.g., "1.2s") or "skipped" if it didn't run.
    const STAGE_ORDER: Array<{ key: string; label: string }> = [
      { key: 'token_fetch', label: 'Token fetch' },
      { key: 'domain_check', label: 'Domain check' },
      { key: 'claim_extraction', label: 'Claim extraction' },
    ];

    for (const { key, label } of STAGE_ORDER) {
      const ms = stageTimes[key];
      // undefined or -1 means the stage was skipped (no website, no Twitter, etc.)
      if (ms === undefined || ms === -1) {
        sendLog(`${label}: skipped`);
      } else {
        // Format: show seconds if >= 1000ms, otherwise milliseconds
        const formatted = ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
        sendLog(`${label}: ${formatted}`);
      }
    }

    // Total pipeline time — from the very start of extractClaims() to now
    const totalMs = Math.round(performance.now() - pipelineStart);
    const totalFormatted = totalMs >= 1000 ? `${(totalMs / 1000).toFixed(1)}s` : `${totalMs}ms`;
    sendLog(`Total: ${totalFormatted}`);

    sendLog('Done!');
    return {
      token,
      tier1,
      twitter: twitterAnalysis,
      ...(!token.website && { error: 'No website linked' }),
    };
  }
}
