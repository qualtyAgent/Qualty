import { NotFoundException } from '@nestjs/common';

import { SprinterService } from '../../src/sprinter/sprinter.service';
import { toSprintResult, type SprintWithToken } from '../../src/sprinter/sprint.converters';
import {
  createMockCrawlService,
  createMockSprintRepository,
  createMockTokenMetadataService,
  createMockTokenService,
  createMockValkeyService,
  mockToken,
  mockTokenRow,
} from '../mocks/factories';
import { ScanResult } from '../../src/sprinter/crawl.service';
import { Token } from '../../src/types/token';

// ====================================================================
// Module mocks — hoisted before any import triggers them.
// ====================================================================

const mockSendLog = jest.fn();
jest.mock('../../src/utils/sse-context', () => ({
  SseContext: {
    getInstance: () => ({ sendLog: mockSendLog }),
  },
}));

// Mock domain check — return a simple "custom" result by default.
// Tests that need specific domain types can override via mockReturnValue.
const mockRunDomainCheck = jest.fn().mockReturnValue({ passed: true, domainType: 'custom' });
jest.mock('../../src/utils/domain', () => ({
  runDomainCheck: (...args: unknown[]) => mockRunDomainCheck(...args),
}));

describe('SprinterService', () => {
  let service: SprinterService;
  let tokenService: ReturnType<typeof createMockTokenService>;
  let tokenMetadataService: ReturnType<typeof createMockTokenMetadataService>;
  let crawlService: ReturnType<typeof createMockCrawlService>;
  let sprintRepository: ReturnType<typeof createMockSprintRepository>;
  let valkey: ReturnType<typeof createMockValkeyService>;

  beforeEach(() => {
    jest.clearAllMocks();

    tokenService = createMockTokenService();
    tokenMetadataService = createMockTokenMetadataService();
    crawlService = createMockCrawlService();
    sprintRepository = createMockSprintRepository();
    valkey = createMockValkeyService();

    service = new SprinterService(
      tokenService as any,
      tokenMetadataService as any,
      crawlService as any,
      sprintRepository as any,
      valkey as any,
    );
  });

  // ── Shared test data ───────────────────────────────────────────────

  const defaultToken: Token = mockToken({
    address: 'So1anaAddr3ss',
    website: 'https://testtoken.com',
    twitter: 'https://x.com/testtoken',
  });

  /** Default scan result returned by the crawl service. */
  const defaultScanResult: ScanResult = {
    pages: [{ innerText: 'Welcome', html: '<html></html>', url: 'https://testtoken.com' }],
    visitedUrls: ['https://testtoken.com'],
    checks: [
      { type: 'ca', status: 'match', summary: 'CA found', expected: 'So1anaAddr3ss', found: 'So1anaAddr3ss' },
      {
        type: 'social_twitter',
        status: 'match',
        summary: 'Twitter matches',
        expected: 'testtoken',
        found: 'testtoken',
      },
    ],
  };

  /**
   * Sets up mocks for a full crawl flow: token cached, crawl succeeds,
   * sprint repository saves and returns the entity.
   */
  const setupHappyPath = () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    crawlService.scan.mockResolvedValue(defaultScanResult);
    // The save mock returns a SprintRow with an id (used for log correlation)
    sprintRepository.create.mockResolvedValue({ id: 'sprint-uuid-123' } as any);
  };

  // ============================
  // findCached() — read-only DB lookup
  // ============================

  describe('findCached()', () => {
    test('returns SprintResult when a cached entity exists', async () => {
      const cachedRow: SprintWithToken = {
        id: 'cached-uuid',
        checks: defaultScanResult.checks,
        pagesVisited: ['https://testtoken.com'],
        siteUnreachable: false,
        durationMs: 5000,
        error: null,
        domainCheckResult: { passed: true, domainType: 'custom' },
        token: mockTokenRow(),
        tokenAddress: 'So1anaAddr3ss',
        createdAt: new Date(),
        updatedAt: new Date(),
      } as SprintWithToken;
      sprintRepository.findLatestByAddress.mockResolvedValue(cachedRow);

      const result = await service.findCached('So1anaAddr3ss');

      expect(sprintRepository.findLatestByAddress).toHaveBeenCalledWith('So1anaAddr3ss');
      expect(result).not.toBeNull();
      expect(result!.checks).toEqual(defaultScanResult.checks);
      expect(result!.durationMs).toBe(5000);
    });

    test('returns null when no cached entity exists', async () => {
      sprintRepository.findLatestByAddress.mockResolvedValue(null);

      const result = await service.findCached('unknownAddr');

      expect(result).toBeNull();
    });
  });

  // ============================
  // getStatus() — Valkey check + DB lookup
  // ============================

  describe('getStatus()', () => {
    const address = 'So1anaAddr3ss';

    test('returns in_progress when Valkey lock exists', async () => {
      valkey.exists.mockResolvedValue(true);

      const result = await service.getStatus(address);

      expect(valkey.exists).toHaveBeenCalledWith('sprint:running:So1anaAddr3ss');
      expect(result).toEqual({ status: 'in_progress' });
      expect(sprintRepository.findLatestByAddress).not.toHaveBeenCalled();
    });

    test('returns completed with result when cached', async () => {
      const cachedRow: SprintWithToken = {
        id: 'cached-uuid',
        checks: defaultScanResult.checks,
        pagesVisited: ['https://testtoken.com'],
        siteUnreachable: false,
        durationMs: 3000,
        error: null,
        domainCheckResult: { passed: true, domainType: 'custom' },
        token: mockTokenRow(),
        tokenAddress: 'So1anaAddr3ss',
        createdAt: new Date(),
        updatedAt: new Date(),
      } as SprintWithToken;
      sprintRepository.findLatestByAddress.mockResolvedValue(cachedRow);

      const result = await service.getStatus(address);

      expect(result).toEqual({ status: 'completed', result: toSprintResult(cachedRow) });
    });

    test('throws NotFoundException when no lock and no cached result', async () => {
      sprintRepository.findLatestByAddress.mockResolvedValue(null);

      await expect(service.getStatus(address)).rejects.toThrow(NotFoundException);
    });

    test('prioritizes Valkey lock over cached DB result', async () => {
      valkey.exists.mockResolvedValue(true);

      const result = await service.getStatus(address);

      expect(result).toEqual({ status: 'in_progress' });
      expect(sprintRepository.findLatestByAddress).not.toHaveBeenCalled();
    });
  });

  // ============================
  // Token resolution
  // ============================

  describe('token resolution', () => {
    test('returns error when token is not found from any source', async () => {
      tokenService.findCached.mockResolvedValue(null);
      tokenMetadataService.fetchToken.mockResolvedValue(null);

      const result = await service.run('unknownAddress', false);

      expect(result.error).toContain('Token not found');
      expect(result.checks).toEqual([]);
      expect(result.tokenResult).toBeUndefined();
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
    });

    test('uses cached token when available', async () => {
      setupHappyPath();

      await service.run('So1anaAddr3ss', false);

      // Should NOT have called fetchToken since the cache hit
      expect(tokenMetadataService.fetchToken).not.toHaveBeenCalled();
      expect(crawlService.scan).toHaveBeenCalledWith(defaultToken);
    });

    test('fetches and saves token when not cached', async () => {
      tokenService.findCached.mockResolvedValue(null);
      tokenMetadataService.fetchToken.mockResolvedValue(defaultToken);
      crawlService.scan.mockResolvedValue(defaultScanResult);
      sprintRepository.create.mockResolvedValue({ id: 'sprint-uuid-123' } as any);

      await service.run('So1anaAddr3ss', false);

      expect(tokenMetadataService.fetchToken).toHaveBeenCalledWith('So1anaAddr3ss');
      expect(tokenService.save).toHaveBeenCalledWith(defaultToken);
    });
  });

  // ============================
  // No website
  // ============================

  describe('no website', () => {
    test('returns error when token has no website', async () => {
      const noWebsiteToken = mockToken({ website: undefined });
      tokenService.findCached.mockResolvedValue(noWebsiteToken);

      const result = await service.run('So1anaAddr3ss', false);

      expect(result.error).toContain('no website');
      expect(result.tokenResult).toEqual(noWebsiteToken);
      expect(result.checks).toEqual([]);
      // Should NOT have called the crawler
      expect(crawlService.scan).not.toHaveBeenCalled();
    });
  });

  // ============================
  // Cache behavior
  // ============================

  describe('cache behavior', () => {
    test('returns cached result when available and force is false', async () => {
      tokenService.findCached.mockResolvedValue(defaultToken);
      const cachedRow: SprintWithToken = {
        id: 'cached-uuid',
        checks: defaultScanResult.checks,
        pagesVisited: ['https://testtoken.com'],
        siteUnreachable: false,
        durationMs: 5000,
        error: null,
        domainCheckResult: { passed: true, domainType: 'custom' },
        token: mockTokenRow(),
        tokenAddress: 'So1anaAddr3ss',
        createdAt: new Date(),
        updatedAt: new Date(),
      } as SprintWithToken;
      sprintRepository.findLatestByAddress.mockResolvedValue(cachedRow);

      const result = await service.run('So1anaAddr3ss', false);

      // Should return cached data without crawling
      expect(crawlService.scan).not.toHaveBeenCalled();
      expect(result.checks).toEqual(defaultScanResult.checks);
      expect(result.durationMs).toBe(5000);
      // Should have sent a user-friendly cache-hit SSE log
      const logs = mockSendLog.mock.calls.map((c: string[]) => c[0]);
      expect(logs).toContain('Previous scan results found');
    });

    test('bypasses cache when force is true', async () => {
      setupHappyPath();

      await service.run('So1anaAddr3ss', true);

      // Should NOT have checked the sprint cache
      expect(sprintRepository.findLatestByAddress).not.toHaveBeenCalled();
      // Should have crawled
      expect(crawlService.scan).toHaveBeenCalled();
    });

    test('crawls when no cached result exists', async () => {
      tokenService.findCached.mockResolvedValue(defaultToken);
      sprintRepository.findLatestByAddress.mockResolvedValue(null);
      crawlService.scan.mockResolvedValue(defaultScanResult);
      sprintRepository.create.mockResolvedValue({ id: 'sprint-uuid-123' } as any);

      await service.run('So1anaAddr3ss', false);

      expect(crawlService.scan).toHaveBeenCalled();
    });

    test('persists crawl result to the database', async () => {
      setupHappyPath();

      await service.run('So1anaAddr3ss', true);

      expect(sprintRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          address: 'So1anaAddr3ss',
          checks: defaultScanResult.checks,
          pagesVisited: defaultScanResult.visitedUrls,
          siteUnreachable: false,
        }),
      );
    });
  });

  // ============================
  // In-flight tracking (Valkey)
  // ============================

  describe('in-flight tracking', () => {
    test('returns early when another scan is already running', async () => {
      tokenService.findCached.mockResolvedValue(defaultToken);
      sprintRepository.findLatestByAddress.mockResolvedValue(null);
      // Simulate another crawl in progress
      valkey.exists.mockResolvedValue(true);

      const result = await service.run('So1anaAddr3ss', false);

      expect(result.error).toContain('already in progress');
      expect(crawlService.scan).not.toHaveBeenCalled();
    });

    test('sets Valkey key before crawling and deletes after', async () => {
      setupHappyPath();

      await service.run('So1anaAddr3ss', true);

      // Should have set the running key with a TTL
      expect(valkey.set).toHaveBeenCalledWith('sprint:running:So1anaAddr3ss', true, 120);
      // Should have deleted the key after crawl completes
      expect(valkey.del).toHaveBeenCalledWith('sprint:running:So1anaAddr3ss');
    });

    test('deletes Valkey key even when crawl throws', async () => {
      tokenService.findCached.mockResolvedValue(defaultToken);
      sprintRepository.findLatestByAddress.mockResolvedValue(null);
      crawlService.scan.mockRejectedValue(new Error('Browser crashed'));

      // The service should propagate the error but still clean up Valkey
      await expect(service.run('So1anaAddr3ss', false)).rejects.toThrow('Browser crashed');
      expect(valkey.del).toHaveBeenCalledWith('sprint:running:So1anaAddr3ss');
    });
  });

  // ============================
  // Happy path
  // ============================

  describe('happy path', () => {
    beforeEach(setupHappyPath);

    test('returns full SprintResult with token, checks, and pages', async () => {
      const result = await service.run('So1anaAddr3ss', true);

      expect(result.tokenResult).toEqual(defaultToken);
      expect(result.checks).toEqual(defaultScanResult.checks);
      expect(result.pagesVisited).toEqual(defaultScanResult.visitedUrls);
      expect(result.siteUnreachable).toBe(false);
      expect(result.error).toBeUndefined();
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
    });

    test('runs domain check on token website', async () => {
      await service.run('So1anaAddr3ss', true);

      expect(mockRunDomainCheck).toHaveBeenCalledWith('https://testtoken.com');
    });

    test('includes domain check result', async () => {
      mockRunDomainCheck.mockReturnValue({ passed: false, reason: 'Social link (x.com)', domainType: 'social' });

      const result = await service.run('So1anaAddr3ss', true);

      expect(result.domainCheckResult).toEqual({
        passed: false,
        reason: 'Social link (x.com)',
        domainType: 'social',
      });
    });

    test('sends SSE progress logs', async () => {
      await service.run('So1anaAddr3ss', true);

      const logMessages = mockSendLog.mock.calls.map((call: string[]) => call[0]);
      // Should log token lookup, website info, and completion
      expect(logMessages).toContain('Looking up token info...');
      expect(logMessages.some((msg: string) => msg.includes('Token info loaded'))).toBe(true);
      expect(logMessages.some((msg: string) => msg.includes('Website:'))).toBe(true);
      expect(logMessages.some((msg: string) => msg.includes('Sprint complete'))).toBe(true);
    });
  });

  // ============================
  // Site unreachable
  // ============================

  describe('site unreachable', () => {
    test('sets siteUnreachable when crawler returns no pages', async () => {
      tokenService.findCached.mockResolvedValue(defaultToken);
      crawlService.scan.mockResolvedValue({
        pages: [],
        visitedUrls: [],
        checks: [
          { type: 'ca', status: 'not_found', summary: 'Site unreachable' },
          { type: 'social_twitter', status: 'not_found', summary: 'Site unreachable' },
        ],
      });
      sprintRepository.create.mockResolvedValue({ id: 'sprint-uuid-123' } as any);

      const result = await service.run('So1anaAddr3ss', true);

      expect(result.siteUnreachable).toBe(true);
      expect(result.pagesVisited).toEqual([]);
    });

    test('sends SSE log when site is unreachable', async () => {
      tokenService.findCached.mockResolvedValue(defaultToken);
      crawlService.scan.mockResolvedValue({ pages: [], visitedUrls: [], checks: [] });
      sprintRepository.create.mockResolvedValue({ id: 'sprint-uuid-123' } as any);

      await service.run('So1anaAddr3ss', true);

      const logMessages = mockSendLog.mock.calls.map((call: string[]) => call[0]);
      expect(logMessages).toContain('Site unreachable — skipping checks');
    });
  });

  // ============================
  // Duration tracking
  // ============================

  describe('duration tracking', () => {
    test('includes durationMs in result', async () => {
      tokenService.findCached.mockResolvedValue(null);
      tokenMetadataService.fetchToken.mockResolvedValue(null);

      const result = await service.run('So1anaAddr3ss', false);

      // Should be a positive number (performance.now() difference)
      expect(typeof result.durationMs).toBe('number');
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
    });
  });
});
