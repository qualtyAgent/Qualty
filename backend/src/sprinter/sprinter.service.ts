/**
 * @module sprinter/sprinter.service
 *
 * Orchestrates the Sprinter flow: fetch token metadata (cached or fresh),
 * scan the website for CA presence and Twitter/X link consistency, and
 * return a SprintResult with traffic-light verdicts.
 *
 * Results are cached in PostgreSQL via {@link SprintRepository}. Repeat
 * scans return the cached result instantly unless `force` is true.
 * Concurrent crawls for the same token are prevented via a Valkey key
 * (`sprint:running:{address}`) that acts as a lightweight lock.
 */

import { Injectable, Logger, NotFoundException } from '@nestjs/common';

import { ValkeyService } from '../infrastructure/valkey/valkey.service';
import { TokenService } from '../token/token.service';
import { TokenMetadataService } from '../token/token-metadata.service';
import { SprintResult, SprintStatusResponse } from '../types/sprinter';
import { Token } from '../types/token';
import { runDomainCheck } from '../utils/domain';
import { SseContext } from '../utils/sse-context';
import { CrawlService } from './crawl.service';
import { toSprintResult } from './sprint.converters';
import { SprintRepository } from './sprint.repository';

/** Valkey key prefix for tracking in-flight sprinter crawls. */
const SPRINT_RUNNING_PREFIX = 'sprint:running:';

/** TTL for the sprint tracking key (2 minutes safety net). */
const SPRINT_RUNNING_TTL_SECONDS = 120;

@Injectable()
export class SprinterService {
  private readonly logger = new Logger(SprinterService.name);

  constructor(
    private readonly tokenService: TokenService,
    private readonly tokenMetadataService: TokenMetadataService,
    private readonly crawlService: CrawlService,
    private readonly sprintRepository: SprintRepository,
    private readonly valkey: ValkeyService,
  ) {}

  /**
   * Returns the sprint status for a token: `completed` with the result if cached,
   * `in_progress` if a crawl is currently running, or throws 404 if neither.
   */
  async getStatus(address: string): Promise<SprintStatusResponse> {
    const isRunning = await this.valkey.exists(`${SPRINT_RUNNING_PREFIX}${address}`);
    if (isRunning) return { status: 'in_progress' };

    const cached = await this.sprintRepository.findLatestByAddress(address);
    if (cached) return { status: 'completed', result: toSprintResult(cached) };

    throw new NotFoundException('No sprint result found for this token');
  }

  /**
   * Looks up a cached sprint result for a token address.
   * Returns the converted SprintResult or null if no sprint has been run.
   * Read-only — never triggers a crawl. Used by the public API.
   */
  async findCached(address: string): Promise<SprintResult | null> {
    const row = await this.sprintRepository.findLatestByAddress(address);
    return row ? toSprintResult(row) : null;
  }

  /**
   * Full sprinter flow: fetch token metadata, scan the website,
   * and return traffic-light verdicts for CA and Twitter checks.
   *
   * Checks the database for a cached result first. If one exists and
   * `force` is false, returns it immediately. Otherwise crawls the
   * website and persists the result for future use.
   *
   * Uses a Valkey key to prevent duplicate crawls when multiple users
   * scan the same token simultaneously.
   *
   * @param address - Solana token contract address.
   * @param force - When true, bypasses the cache and re-crawls.
   * @returns SprintResult with traffic-light verdicts.
   */
  async run(address: string, force: boolean): Promise<SprintResult> {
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

    // --- Cache check ---
    if (!force) {
      const cached = await this.sprintRepository.findLatestByAddress(address);
      if (cached) {
        sse.sendLog('Previous scan results found');
        this.logger.log(`Cache hit for ${address}`);
        return toSprintResult(cached);
      }
    }

    // --- In-flight check (Valkey) ---
    const runningKey = `${SPRINT_RUNNING_PREFIX}${address}`;
    const isRunning = await this.valkey.exists(runningKey);
    if (isRunning) {
      sse.sendLog('Scan already in progress');
      this.logger.log(`Scan already in progress for ${address}`);
      return {
        tokenResult: token,
        domainCheckResult: runDomainCheck(token.website),
        checks: [],
        pagesVisited: [],
        durationMs: performance.now() - start,
        siteUnreachable: false,
        error: 'Another scan is already in progress for this token',
      };
    }

    // --- Mark as running + crawl ---
    await this.valkey.set(runningKey, true, SPRINT_RUNNING_TTL_SECONDS);

    try {
      return await this.crawlAndPersist(token, start);
    } finally {
      // Always clean up the tracking key when the crawl finishes (or errors)
      await this.valkey.del(runningKey);
    }
  }

  // ====================================================================
  // Private methods
  // ====================================================================

  /**
   * Runs the actual crawl and persists the result to the database.
   * Separated from `run()` so the Valkey lock cleanup in `finally`
   * doesn't wrap the cache-hit / early-return paths.
   */
  private async crawlAndPersist(token: Token, start: number): Promise<SprintResult> {
    const sse = SseContext.getInstance();
    const domainCheckResult = runDomainCheck(token.website!);
    sse.sendLog(`Website: ${token.website} (${domainCheckResult.domainType})`);

    // --- Stage 2: Scan website + run checks ---
    const { pages, visitedUrls, checks } = await this.crawlService.scan(token);
    const siteUnreachable = pages.length === 0;

    if (siteUnreachable) sse.sendLog('Site unreachable — skipping checks');

    const durationMs = performance.now() - start;
    sse.sendLog(`Sprint complete in ${(durationMs / 1000).toFixed(1)}s — ${pages.length} page(s) scanned`);

    // --- Persist result ---
    const entity = await this.sprintRepository.create({
      address: token.address,
      checks,
      pagesVisited: visitedUrls,
      siteUnreachable,
      durationMs,
      domainCheckResult,
      error: undefined,
    });

    const duration = (durationMs / 1000).toFixed(1);
    this.logger.log(
      `[sprint:${entity.id}] Crawl complete for ${token.address}` + ` — ${pages.length} pages in ${duration}s`,
    );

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
