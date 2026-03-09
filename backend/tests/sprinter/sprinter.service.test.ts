import { SprinterService } from '../../src/sprinter/sprinter.service';
import {
  createMockCrawlService,
  createMockTokenMetadataService,
  createMockTokenService,
  mockToken,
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

  beforeEach(() => {
    jest.clearAllMocks();

    tokenService = createMockTokenService();
    tokenMetadataService = createMockTokenMetadataService();
    crawlService = createMockCrawlService();

    service = new SprinterService(tokenService as any, tokenMetadataService as any, crawlService as any);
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

  // ============================
  // Token resolution
  // ============================

  describe('token resolution', () => {
    test('returns error when token is not found from any source', async () => {
      tokenService.findCached.mockResolvedValue(null);
      tokenMetadataService.fetchToken.mockResolvedValue(null);

      const result = await service.run('unknownAddress');

      expect(result.error).toContain('Token not found');
      expect(result.checks).toEqual([]);
      expect(result.tokenResult).toBeUndefined();
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
    });

    test('uses cached token when available', async () => {
      tokenService.findCached.mockResolvedValue(defaultToken);
      crawlService.scan.mockResolvedValue(defaultScanResult);

      await service.run('So1anaAddr3ss');

      // Should NOT have called fetchToken since the cache hit
      expect(tokenMetadataService.fetchToken).not.toHaveBeenCalled();
      expect(crawlService.scan).toHaveBeenCalledWith(defaultToken);
    });

    test('fetches and saves token when not cached', async () => {
      tokenService.findCached.mockResolvedValue(null);
      tokenMetadataService.fetchToken.mockResolvedValue(defaultToken);
      crawlService.scan.mockResolvedValue(defaultScanResult);

      await service.run('So1anaAddr3ss');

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

      const result = await service.run('So1anaAddr3ss');

      expect(result.error).toContain('no website');
      expect(result.tokenResult).toEqual(noWebsiteToken);
      expect(result.checks).toEqual([]);
      // Should NOT have called the crawler
      expect(crawlService.scan).not.toHaveBeenCalled();
    });
  });

  // ============================
  // Happy path
  // ============================

  describe('happy path', () => {
    beforeEach(() => {
      tokenService.findCached.mockResolvedValue(defaultToken);
      crawlService.scan.mockResolvedValue(defaultScanResult);
    });

    test('returns full SprintResult with token, checks, and pages', async () => {
      const result = await service.run('So1anaAddr3ss');

      expect(result.tokenResult).toEqual(defaultToken);
      expect(result.checks).toEqual(defaultScanResult.checks);
      expect(result.pagesVisited).toEqual(defaultScanResult.visitedUrls);
      expect(result.siteUnreachable).toBe(false);
      expect(result.error).toBeUndefined();
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
    });

    test('runs domain check on token website', async () => {
      await service.run('So1anaAddr3ss');

      expect(mockRunDomainCheck).toHaveBeenCalledWith('https://testtoken.com');
    });

    test('includes domain check result', async () => {
      mockRunDomainCheck.mockReturnValue({ passed: false, reason: 'Social link (x.com)', domainType: 'social' });

      const result = await service.run('So1anaAddr3ss');

      expect(result.domainCheckResult).toEqual({
        passed: false,
        reason: 'Social link (x.com)',
        domainType: 'social',
      });
    });

    test('sends SSE progress logs', async () => {
      await service.run('So1anaAddr3ss');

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

      const result = await service.run('So1anaAddr3ss');

      expect(result.siteUnreachable).toBe(true);
      expect(result.pagesVisited).toEqual([]);
    });

    test('sends SSE log when site is unreachable', async () => {
      tokenService.findCached.mockResolvedValue(defaultToken);
      crawlService.scan.mockResolvedValue({ pages: [], visitedUrls: [], checks: [] });

      await service.run('So1anaAddr3ss');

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

      const result = await service.run('So1anaAddr3ss');

      // Should be a positive number (performance.now() difference)
      expect(typeof result.durationMs).toBe('number');
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
    });
  });
});
