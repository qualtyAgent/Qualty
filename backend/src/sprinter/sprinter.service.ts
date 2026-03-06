/**
 * @module sprinter/sprinter.service
 *
 * Orchestrates the Sprinter flow: fetch token metadata (cached or fresh),
 * crawl the website for CA presence and Twitter/X link consistency, and
 * return a SprintResult with traffic-light verdicts.
 *
 * Uses incremental checking — runs checks after each newly extracted page
 * and signals the crawler to stop early once everything is resolved.
 */

import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';

import { closePage, getContext } from '../services/browser/browser.runtime';
import { TokenService } from '../token/token.service';
import { TokenMetadataService } from '../token/token-metadata.service';
import { SprintCheckResult, SprintResult } from '../types/sprinter';
import { Token } from '../types/token';
import { DomainCheckResult } from '../types/verification-pipeline';
import { runDomainCheck } from '../utils/domain';
import { SseContext } from '../utils/sse-context';
import { PageData, runCaCheck } from './checks/ca-check';
import { runTwitterCheck } from './checks/social-check';
import { crawlSite, SPRINT_TIMEOUT_MS } from './utils/crawl';

@Injectable()
export class SprinterService {
  private readonly logger = new Logger(SprinterService.name);

  constructor(
    private readonly tokenService: TokenService,
    private readonly tokenMetadataService: TokenMetadataService,
  ) {}

  /**
   * Full sprinter flow: fetch token metadata, crawl the website,
   * and check for CA presence + Twitter/X link consistency.
   *
   * Checks run incrementally as pages are crawled. When the CA is found
   * (match or mismatch) and the Twitter check is resolved, the crawler
   * stops early to save time.
   *
   * @param address - Solana token contract address.
   * @returns SprintResult with traffic-light verdicts.
   */
  async run(address: string): Promise<SprintResult> {
    const start = Date.now();
    const sendLog = (msg: string) => SseContext.getInstance().sendLog(msg);

    // --- Stage 1: Token metadata ---
    sendLog('Fetching token metadata...');
    const token = await this.resolveToken(address);

    if (!token.website) {
      return {
        tokenResult: token,
        domainCheckResult: null,
        checks: [],
        pagesVisited: [],
        durationMs: Date.now() - start,
        siteUnreachable: false,
        error: 'Token has no website linked — nothing to scan',
      };
    }

    const domainCheckResult: DomainCheckResult = runDomainCheck(token.website);
    sendLog(`Website: ${token.website} (${domainCheckResult.domainType})`);

    // --- Stage 2: Crawl with incremental checking ---
    // Shared page array — the onPage callback and shouldStop both read
    // from this to run incremental checks during the crawl.
    const pages: PageData[] = [];
    let visitedUrls: string[] = [];
    let siteUnreachable = false;
    let context;
    let earlyExit = false;

    /**
     * Called by the crawler each time a new page is extracted. Runs
     * checks on the accumulated pages and flips earlyExit when the
     * CA is found and twitter is resolved.
     */
    const onPage = (page: PageData): void => {
      if (earlyExit) return;
      pages.push(page);

      const ca = runCaCheck(pages, address);
      const caResolved = ca.flag === 'match' || ca.flag === 'mismatch';
      if (!caResolved) return;

      // CA found — check if twitter is also resolved
      const tw = runTwitterCheck(pages, token.twitter);
      const twResolved = tw.flag !== 'not_found' || !token.twitter;

      if (twResolved) {
        earlyExit = true;
        sendLog('All checks resolved — stopping crawl early');
      }
    };

    try {
      context = await getContext();
      const deadline = Date.now() + SPRINT_TIMEOUT_MS;

      const crawlResult = await crawlSite(context, token.website, {
        sendLog,
        deadline,
        shouldStop: () => earlyExit,
        onPage,
      });

      visitedUrls = crawlResult.visitedUrls;

      if (pages.length === 0) {
        siteUnreachable = true;
      }
    } catch (err) {
      this.logger.error(`Browser crawl failed: ${err instanceof Error ? err.message : String(err)}`);
      siteUnreachable = true;
    } finally {
      if (context) {
        await closePage(context);
      }
    }

    // --- Stage 3: Final checks ---
    const checks: SprintCheckResult[] = [];

    if (siteUnreachable) {
      sendLog('Site unreachable — skipping checks');
      checks.push({
        check: 'ca',
        flag: 'not_found',
        summary: 'Site unreachable — could not check for contract address',
        expected: address,
      });
      checks.push({
        check: 'social_twitter',
        flag: 'not_found',
        summary: 'Site unreachable — could not check Twitter/X links',
      });
    } else {
      // Final check pass on the complete page set
      checks.push(runCaCheck(pages, address));
      checks.push(runTwitterCheck(pages, token.twitter));
    }

    const durationMs = Date.now() - start;
    sendLog(`Sprint complete in ${(durationMs / 1000).toFixed(1)}s — ${pages.length} page(s) scanned`);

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
   *
   * @throws HttpException if the token can't be found from any source.
   */
  private async resolveToken(address: string): Promise<Token> {
    const cached = await this.tokenService.findCached(address);
    if (cached) {
      SseContext.getInstance().sendLog('Token found in cache');
      return cached;
    }

    SseContext.getInstance().sendLog('Token not cached — fetching from DexScreener / pump.fun...');
    const token = await this.tokenMetadataService.fetchToken(address);
    if (!token) {
      throw new HttpException('Token not found on DexScreener or pump.fun', HttpStatus.NOT_FOUND);
    }

    await this.tokenService.save(token);
    return token;
  }
}
