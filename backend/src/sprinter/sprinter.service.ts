/**
 * @module sprinter/sprinter.service
 *
 * Orchestrates the Sprinter flow: fetch token metadata (cached or fresh),
 * scan the website for CA presence and Twitter/X link consistency, and
 * return a SprintResult with traffic-light verdicts.
 */

import { Injectable, Logger } from '@nestjs/common';

import { TokenService } from '../token/token.service';
import { TokenMetadataService } from '../token/token-metadata.service';
import { SprintResult } from '../types/sprinter';
import { Token } from '../types/token';
import { runDomainCheck } from '../utils/domain';
import { SseContext } from '../utils/sse-context';
import { CrawlService } from './crawl.service';

@Injectable()
export class SprinterService {
  private readonly logger = new Logger(SprinterService.name);

  constructor(
    private readonly tokenService: TokenService,
    private readonly tokenMetadataService: TokenMetadataService,
    private readonly crawlService: CrawlService,
  ) {}

  /**
   * Full sprinter flow: fetch token metadata, scan the website,
   * and return traffic-light verdicts for CA and Twitter checks.
   *
   * @param address - Solana token contract address.
   * @returns SprintResult with traffic-light verdicts.
   */
  async run(address: string): Promise<SprintResult> {
    const start = performance.now();
    const sse = SseContext.getInstance();

    // --- Stage 1: Token metadata ---
    sse.sendLog('Looking up token info...');
    const token = await this.resolveToken(address);

    if (!token) {
      return {
        domainCheckResult: null,
        checks: [],
        pagesVisited: [],
        durationMs: performance.now() - start,
        siteUnreachable: false,
        error: 'Token not found — only Solana tokens are supported',
      };
    }

    if (!token.website) {
      return {
        tokenResult: token,
        domainCheckResult: null,
        checks: [],
        pagesVisited: [],
        durationMs: performance.now() - start,
        siteUnreachable: false,
        error: 'Token has no website linked — nothing to scan',
      };
    }

    const domainCheckResult = runDomainCheck(token.website);
    sse.sendLog(`Website: ${token.website} (${domainCheckResult.domainType})`);

    // --- Stage 2: Scan website + run checks ---
    const { pages, visitedUrls, checks } = await this.crawlService.scan(token);
    const siteUnreachable = pages.length === 0;

    if (siteUnreachable) sse.sendLog('Site unreachable — skipping checks');

    const durationMs = performance.now() - start;
    sse.sendLog(`Sprint complete in ${(durationMs / 1000).toFixed(1)}s — ${pages.length} page(s) scanned`);

    return {
      tokenResult: token,
      domainCheckResult,
      checks,
      pagesVisited: visitedUrls,
      durationMs,
      siteUnreachable,
    };
  }

  /**
   * Resolves token metadata: checks DB cache first, then fetches from
   * DexScreener / pump.fun and persists for future use.
   * Returns null if the token can't be found from any source.
   */
  private async resolveToken(address: string): Promise<Token | null> {
    const sse = SseContext.getInstance();

    const cached = await this.tokenService.findCached(address);
    if (cached) {
      sse.sendLog('Token info loaded');
      return cached;
    }

    sse.sendLog('Fetching token info...');
    const token = await this.tokenMetadataService.fetchToken(address);
    if (!token) return null;

    await this.tokenService.save(token);
    return token;
  }
}
