import { Subject } from 'rxjs';

import { CONFIG } from '../../src/config';
import { MonitorFeedToken } from '../../src/types/monitor';
import { MonitorService } from '../../src/monitor/monitor.service';

/** SOL/USD price returned by the mocked Binance call below — referenced by mcap assertions. */
const MOCK_SOL_USD_PRICE = 140;

// SolPriceRuntime calls axios.get on start — mock it to avoid real HTTP calls
jest.mock('axios', () => ({
  get: jest.fn().mockResolvedValue({ data: { price: '140.00' } }),
}));

const mockFeedToken = (overrides: Partial<MonitorFeedToken> = {}): MonitorFeedToken => ({
  address: 'Mint1',
  symbol: 'TST',
  name: 'TestToken',
  image: null,
  twitterUrl: 'https://x.com/test',
  twitterHandle: 'test',
  websiteUrl: 'https://test.com',
  detectedAt: new Date().toISOString(),
  ...overrides,
});

const createMocks = () => {
  const tokenSubject = new Subject();

  const pumpPortal = {
    token$: tokenSubject.asObservable(),
    trade$: new Subject().asObservable(),
    connect: jest.fn(),
    disconnect: jest.fn(),
    subscribeTrades: jest.fn(),
    unsubscribeTrades: jest.fn(),
  };

  const tokenMetadata = {
    fetchFromIpfs: jest.fn().mockResolvedValue({
      name: 'TestToken',
      symbol: 'TST',
      twitter: 'https://x.com/test',
      website: 'https://test.com',
      image: null,
    }),
  };

  const filterService = {
    tryBuild: jest.fn().mockReturnValue(mockFeedToken()),
  };

  const valkey = {
    setNx: jest.fn().mockResolvedValue(true),
    publish: jest.fn().mockResolvedValue(undefined),
  };

  const monitorStatsService = {
    incrementStat: jest.fn().mockResolvedValue(undefined),
    getStats: jest.fn().mockResolvedValue({}),
    getTodayStats: jest.fn().mockResolvedValue({}),
    getStatsDate: jest.fn().mockResolvedValue(null),
    setStatsDate: jest.fn().mockResolvedValue(undefined),
    resetTodayStats: jest.fn().mockResolvedValue(undefined),
  };

  const mcapCache = {
    clearMcapCache: jest.fn().mockResolvedValue(undefined),
    setMcap: jest.fn().mockResolvedValue(undefined),
    removeMcap: jest.fn().mockResolvedValue(undefined),
  };

  const tokenService = {
    saveMonitoredToken: jest.fn().mockResolvedValue(undefined),
  };

  const persistenceService = {
    createMonitoredToken: jest.fn().mockResolvedValue(undefined),
    findByAddress: jest.fn().mockResolvedValue(null),
    findActiveForWatchlist: jest.fn().mockResolvedValue([]),
    updateStatus: jest.fn().mockResolvedValue(true),
    removeMonitoredToken: jest.fn().mockResolvedValue(undefined),
    upsertDailyStats: jest.fn().mockResolvedValue(undefined),
  };

  const httpClient = {
    runPipeline: jest.fn().mockResolvedValue({ twitterResult: { claims: [{ claim: 'test' }] } }),
  };

  const service = new MonitorService(
    pumpPortal as any,
    tokenMetadata as any,
    filterService as any,
    valkey as any,
    monitorStatsService as any,
    mcapCache as any,
    tokenService as any,
    persistenceService as any,
    httpClient as any,
  );

  return {
    service,
    pumpPortal,
    tokenMetadata,
    filterService,
    valkey,
    monitorStatsService,
    mcapCache,
    tokenService,
    persistenceService,
    httpClient,
    tokenSubject,
  };
};

describe('MonitorService', () => {
  describe('onModuleInit', () => {
    it('throws when MONITOR_INTERNAL_SECRET is empty', async () => {
      const { service } = createMocks();
      const original = CONFIG.monitor.internalSecret;
      (CONFIG.monitor as any).internalSecret = '';

      try {
        await expect(service.onModuleInit()).rejects.toThrow('MONITOR_INTERNAL_SECRET is required');
      } finally {
        (CONFIG.monitor as any).internalSecret = original;
      }
    });

    it('clears mcap cache, rebuilds watchlist, starts runtimes, connects', async () => {
      const { service, pumpPortal, mcapCache, persistenceService } = createMocks();

      await service.onModuleInit();
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(mcapCache.clearMcapCache).toHaveBeenCalled();
      expect(persistenceService.findActiveForWatchlist).toHaveBeenCalled();
      expect(pumpPortal.connect).toHaveBeenCalled();

      await service.onModuleDestroy();
    });

    it('does not connect when monitor is disabled', async () => {
      const { service, pumpPortal } = createMocks();
      const { CONFIG } = await import('../../src/config');
      const original = CONFIG.monitor.enabled;
      CONFIG.monitor.enabled = false;

      await service.onModuleInit();

      expect(pumpPortal.connect).not.toHaveBeenCalled();
      CONFIG.monitor.enabled = original;
    });
  });

  describe('onModuleDestroy', () => {
    it('disconnects PumpPortal and clears queue', async () => {
      const { service, pumpPortal } = createMocks();
      await service.onModuleInit();

      await service.onModuleDestroy();

      expect(pumpPortal.disconnect).toHaveBeenCalled();
    });
  });

  describe('processEvent pipeline', () => {
    it('processes a token through the full pipeline', async () => {
      const { service, tokenSubject, valkey, tokenService, persistenceService, monitorStatsService } = createMocks();
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(monitorStatsService.incrementStat).toHaveBeenCalledWith('totalLaunched');
      expect(monitorStatsService.incrementStat).toHaveBeenCalledWith('utilityDetected');
      expect(tokenService.saveMonitoredToken).toHaveBeenCalled();
      expect(persistenceService.createMonitoredToken).toHaveBeenCalledWith('Mint1');
      expect(valkey.publish).toHaveBeenCalledWith(
        'monitor:broadcast',
        expect.objectContaining({ type: 'token', data: expect.objectContaining({ address: 'Mint1' }) }),
      );

      await service.onModuleDestroy();
    });

    it('skips events with no uri', async () => {
      const { service, tokenSubject, valkey } = createMocks();
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: '', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      const tokenPublishes = valkey.publish.mock.calls.filter(
        ([, msg]: [string, Record<string, unknown>]) => msg.type === 'token',
      );
      expect(tokenPublishes).toHaveLength(0);

      await service.onModuleDestroy();
    });

    it('skips when IPFS metadata fetch returns null', async () => {
      const { service, tokenSubject, tokenMetadata, valkey } = createMocks();
      tokenMetadata.fetchFromIpfs.mockResolvedValue(null);
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      const tokenPublishes = valkey.publish.mock.calls.filter(
        ([, msg]: [string, Record<string, unknown>]) => msg.type === 'token',
      );
      expect(tokenPublishes).toHaveLength(0);

      await service.onModuleDestroy();
    });

    it('skips when filter returns null', async () => {
      const { service, tokenSubject, filterService, valkey } = createMocks();
      filterService.tryBuild.mockReturnValue(null);
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      const tokenPublishes = valkey.publish.mock.calls.filter(
        ([, msg]: [string, Record<string, unknown>]) => msg.type === 'token',
      );
      expect(tokenPublishes).toHaveLength(0);

      await service.onModuleDestroy();
    });

    it('skips duplicate domains (dedup)', async () => {
      const { service, tokenSubject, valkey } = createMocks();
      valkey.setNx.mockResolvedValue(false);
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      const tokenPublishes = valkey.publish.mock.calls.filter(
        ([, msg]: [string, Record<string, unknown>]) => msg.type === 'token',
      );
      expect(tokenPublishes).toHaveLength(0);

      await service.onModuleDestroy();
    });

    it('enriches token with marketCapSol and marketCapUsd', async () => {
      const { service, tokenSubject, valkey } = createMocks();
      await service.onModuleInit();

      const marketCapSol = 100;
      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol });
      await new Promise((resolve) => setTimeout(resolve, 10));

      const tokenPublish = valkey.publish.mock.calls.find(
        ([, msg]: [string, Record<string, unknown>]) => msg.type === 'token',
      );
      expect(tokenPublish).toBeDefined();
      expect((tokenPublish![1] as any).data.marketCapSol).toBe(marketCapSol);
      expect((tokenPublish![1] as any).data.marketCapUsd).toBe(marketCapSol * MOCK_SOL_USD_PRICE);

      await service.onModuleDestroy();
    });

    it('seeds the mcap cache with the initial value so REST hydration matches the WS broadcast', async () => {
      const { service, tokenSubject, mcapCache } = createMocks();
      await service.onModuleInit();
      // Constructor called clearMcapCache once; only count seed writes from this test.
      mcapCache.setMcap.mockClear();

      const marketCapSol = 100;
      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol });
      await new Promise((resolve) => setTimeout(resolve, 10));

      // Address comes from the filter mock (Mint1) — same value the WS broadcast carries.
      expect(mcapCache.setMcap).toHaveBeenCalledTimes(1);
      expect(mcapCache.setMcap).toHaveBeenCalledWith('Mint1', marketCapSol, marketCapSol * MOCK_SOL_USD_PRICE);

      await service.onModuleDestroy();
    });

    it('does not seed the cache when PumpPortal sends no marketCapSol', async () => {
      const { service, tokenSubject, mcapCache } = createMocks();
      await service.onModuleInit();
      mcapCache.setMcap.mockClear();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(mcapCache.setMcap).not.toHaveBeenCalled();

      await service.onModuleDestroy();
    });

    it('seeds the mcap cache with null usd when SOL price is not yet available', async () => {
      // Reproduces the cold-start window where MonitorService is up but
      // SolPriceRuntime's first Binance fetch hasn't returned yet (or failed),
      // so getPrice() is null. token.marketCapUsd stays undefined and the
      // `?? null` fallback on the setMcap call is what writes the cache.
      const axiosMock = jest.requireMock('axios') as { get: jest.Mock };
      axiosMock.get.mockRejectedValueOnce(new Error('binance unreachable'));

      const { service, tokenSubject, mcapCache } = createMocks();
      await service.onModuleInit();
      mcapCache.setMcap.mockClear();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: 100 });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(mcapCache.setMcap).toHaveBeenCalledTimes(1);
      expect(mcapCache.setMcap).toHaveBeenCalledWith('Mint1', 100, null);

      await service.onModuleDestroy();
    });

    it('handles Error exceptions gracefully', async () => {
      const { service, tokenSubject, tokenMetadata, valkey } = createMocks();
      tokenMetadata.fetchFromIpfs.mockRejectedValue(new Error('IPFS down'));
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      const tokenPublishes = valkey.publish.mock.calls.filter(
        ([, msg]: [string, Record<string, unknown>]) => msg.type === 'token',
      );
      expect(tokenPublishes).toHaveLength(0);

      await service.onModuleDestroy();
    });

    it('handles non-Error exceptions gracefully', async () => {
      const { service, tokenSubject, tokenMetadata, valkey } = createMocks();
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      tokenMetadata.fetchFromIpfs.mockRejectedValue('raw string');
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      const tokenPublishes = valkey.publish.mock.calls.filter(
        ([, msg]: [string, Record<string, unknown>]) => msg.type === 'token',
      );
      expect(tokenPublishes).toHaveLength(0);

      await service.onModuleDestroy();
    });

    it('logs community when twitterHandle is null', async () => {
      const { service, tokenSubject, filterService } = createMocks();
      filterService.tryBuild.mockReturnValue(mockFeedToken({ twitterHandle: null }));
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      await service.onModuleDestroy();
    });
  });

  describe('buildDedupKey', () => {
    it('normalizes URLs to domain-based keys', async () => {
      const { service, tokenSubject, valkey } = createMocks();
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(valkey.setNx).toHaveBeenCalledWith('monitor:seen:test.com', true, expect.any(Number));

      await service.onModuleDestroy();
    });

    it('falls back to lowercase URL when parsing fails', async () => {
      const { service, tokenSubject, filterService, valkey } = createMocks();
      filterService.tryBuild.mockReturnValue(mockFeedToken({ websiteUrl: '://broken[url' }));
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(valkey.setNx).toHaveBeenCalledWith('monitor:seen:://broken[url', true, expect.any(Number));

      await service.onModuleDestroy();
    });
  });

  describe('stats broadcast', () => {
    it('broadcasts stats after throttle delay', async () => {
      jest.useFakeTimers();
      const { service, tokenSubject, valkey, monitorStatsService } = createMocks();
      monitorStatsService.getStats.mockResolvedValue({ utilityDetected: 12 });
      monitorStatsService.getTodayStats.mockResolvedValue({ utilityDetected: 3 });
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await jest.advanceTimersByTimeAsync(1100);

      const statsBroadcasts = valkey.publish.mock.calls.filter(
        ([, msg]: [string, Record<string, unknown>]) => msg.type === 'stats',
      );
      expect(statsBroadcasts.length).toBeGreaterThanOrEqual(1);
      expect(monitorStatsService.getStats).toHaveBeenCalled();
      expect(monitorStatsService.getTodayStats).toHaveBeenCalled();
      expect(statsBroadcasts).toContainEqual([
        'monitor:broadcast',
        {
          type: 'stats',
          data: {
            allTime: { utilityDetected: 12 },
            today: { utilityDetected: 3 },
          },
        },
      ]);

      jest.useRealTimers();
      await service.onModuleDestroy();
    });

    it('skips stats broadcast when stopped flag is set', async () => {
      jest.useFakeTimers();
      const { service, tokenSubject, valkey } = createMocks();
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });

      // Set stopped directly to simulate the flag being set while timer is pending
      (service as any).stopped = true;
      valkey.publish.mockClear();

      await jest.advanceTimersByTimeAsync(1100);

      const statsBroadcasts = valkey.publish.mock.calls.filter(
        ([, msg]: [string, Record<string, unknown>]) => msg.type === 'stats',
      );
      expect(statsBroadcasts).toHaveLength(0);

      jest.useRealTimers();
      await service.onModuleDestroy();
    });

    it('swallows errors from stats broadcast during shutdown', async () => {
      jest.useFakeTimers();
      const { service, tokenSubject, monitorStatsService } = createMocks();
      await service.onModuleInit();

      // Make getStats throw (simulates Valkey disconnecting during shutdown)
      monitorStatsService.getStats.mockRejectedValue(new Error('connection closed'));

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await jest.advanceTimersByTimeAsync(1100);

      // Should not throw — error is caught silently
      jest.useRealTimers();
      await service.onModuleDestroy();
    });
  });

  describe('queue and concurrency', () => {
    it('queues events when at max in-flight', async () => {
      const { service, tokenSubject, tokenMetadata } = createMocks();
      let resolveIpfs!: (value: any) => void;
      tokenMetadata.fetchFromIpfs.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveIpfs = resolve;
          }),
      );

      await service.onModuleInit();

      // Fill all in-flight slots (default 20)
      for (let i = 0; i < 20; i++) {
        tokenSubject.next({ mint: `M${i}`, uri: `ipfs://t${i}`, name: 'T', symbol: 'T', marketCapSol: null });
      }

      // This one should be queued
      tokenSubject.next({ mint: 'Queued', uri: 'ipfs://queued', name: 'T', symbol: 'T', marketCapSol: null });

      expect(tokenMetadata.fetchFromIpfs).toHaveBeenCalledTimes(20);

      // Resolve one to drain the queue
      resolveIpfs(null);
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(tokenMetadata.fetchFromIpfs).toHaveBeenCalledTimes(21);

      await service.onModuleDestroy();
    });

    it('drops events when queue is full', async () => {
      const { service, tokenSubject, tokenMetadata } = createMocks();
      tokenMetadata.fetchFromIpfs.mockImplementation(() => new Promise(() => {}));

      await service.onModuleInit();

      // Fill in-flight (20) + queue (200) = 220
      for (let i = 0; i < 220; i++) {
        tokenSubject.next({ mint: `M${i}`, uri: `ipfs://t${i}`, name: 'T', symbol: 'T', marketCapSol: null });
      }

      // 221st should be dropped
      tokenSubject.next({ mint: 'Dropped', uri: 'ipfs://dropped', name: 'T', symbol: 'T', marketCapSol: null });

      expect(tokenMetadata.fetchFromIpfs).toHaveBeenCalledTimes(20);

      await service.onModuleDestroy();
    });
  });
});
