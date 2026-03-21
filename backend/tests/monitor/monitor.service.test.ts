import { Subject } from 'rxjs';

import { MonitorFeedToken } from '../../src/types/monitor';
import { MonitorService } from '../../src/monitor/monitor.service';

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
    connect: jest.fn(),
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
  };

  const solPrice = {
    getPrice: jest.fn().mockReturnValue(140),
    start: jest.fn().mockResolvedValue(undefined),
  };

  const tradeWatcher = {
    start: jest.fn(),
    watch: jest.fn(),
    rebuildFromDb: jest.fn().mockResolvedValue(undefined),
  };

  const monitorState = {
    onBecomeLeader: jest.fn(),
    tryAcquireLeader: jest.fn().mockImplementation(async () => {
      const cb = monitorState.onBecomeLeader.mock.calls[0]?.[0];
      if (cb) await cb();
      return true;
    }),
    publish: jest.fn().mockResolvedValue(undefined),
    clearMcapCache: jest.fn().mockResolvedValue(undefined),
    incrementStat: jest.fn().mockResolvedValue(undefined),
    getStats: jest.fn().mockResolvedValue({}),
    getTodayStats: jest.fn().mockResolvedValue({}),
  };

  const tokenService = {
    saveMonitoredToken: jest.fn().mockResolvedValue(undefined),
  };

  const statusRepo = {
    create: jest.fn().mockResolvedValue(undefined),
  };

  const snapshot = {
    start: jest.fn(),
  };

  const service = new MonitorService(
    pumpPortal as any,
    tokenMetadata as any,
    filterService as any,
    valkey as any,
    solPrice as any,
    tradeWatcher as any,
    monitorState as any,
    tokenService as any,
    statusRepo as any,
    snapshot as any,
  );

  return {
    service,
    pumpPortal,
    tokenMetadata,
    filterService,
    valkey,
    solPrice,
    tradeWatcher,
    monitorState,
    tokenService,
    statusRepo,
    tokenSubject,
  };
};

describe('MonitorService', () => {
  describe('onModuleInit', () => {
    it('registers leader callback and acquires lock', async () => {
      const { service, monitorState } = createMocks();

      await service.onModuleInit();

      expect(monitorState.onBecomeLeader).toHaveBeenCalled();
      expect(monitorState.tryAcquireLeader).toHaveBeenCalled();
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

    it('logs when not the leader', async () => {
      const { service, monitorState, pumpPortal } = createMocks();
      monitorState.onBecomeLeader.mockImplementation(() => {});
      monitorState.tryAcquireLeader.mockResolvedValue(false);

      await service.onModuleInit();

      expect(pumpPortal.connect).not.toHaveBeenCalled();
    });
  });

  describe('onBecomeLeader', () => {
    it('subscribes to tokens, rebuilds watchlist, starts watcher, connects', async () => {
      const { service, pumpPortal, tradeWatcher, solPrice } = createMocks();

      await service.onModuleInit();
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(tradeWatcher.rebuildFromDb).toHaveBeenCalled();
      expect(solPrice.start).toHaveBeenCalled();
      expect(tradeWatcher.start).toHaveBeenCalled();
      expect(pumpPortal.connect).toHaveBeenCalled();
    });
  });

  describe('processEvent pipeline', () => {
    it('processes a token through the full pipeline', async () => {
      const { service, tokenSubject, monitorState, tokenService, statusRepo, tradeWatcher } = createMocks();
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(tokenService.saveMonitoredToken).toHaveBeenCalled();
      expect(statusRepo.create).toHaveBeenCalledWith('Mint1');
      expect(monitorState.publish).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'token', data: expect.objectContaining({ address: 'Mint1' }) }),
      );
      expect(tradeWatcher.watch).toHaveBeenCalled();
    });

    it('skips events with no uri', async () => {
      const { service, tokenSubject, monitorState } = createMocks();
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: '', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(monitorState.publish).not.toHaveBeenCalled();
    });

    it('skips when IPFS metadata fetch returns null', async () => {
      const { service, tokenSubject, tokenMetadata, monitorState } = createMocks();
      tokenMetadata.fetchFromIpfs.mockResolvedValue(null);
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(monitorState.publish).not.toHaveBeenCalled();
    });

    it('skips when filter returns null', async () => {
      const { service, tokenSubject, filterService, monitorState } = createMocks();
      filterService.tryBuild.mockReturnValue(null);
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(monitorState.publish).not.toHaveBeenCalled();
    });

    it('skips duplicate domains (dedup)', async () => {
      const { service, tokenSubject, valkey, monitorState } = createMocks();
      valkey.setNx.mockResolvedValue(false);
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(monitorState.publish).not.toHaveBeenCalled();
    });

    it('enriches token with marketCapSol and marketCapUsd', async () => {
      const { service, tokenSubject, monitorState } = createMocks();
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: 100 });
      await new Promise((resolve) => setTimeout(resolve, 10));

      const published = monitorState.publish.mock.calls[0][0] as Record<string, any>;
      expect(published.data.marketCapSol).toBe(100);
      expect(published.data.marketCapUsd).toBe(14000);
    });

    it('skips marketCapUsd when SOL price is unavailable', async () => {
      const { service, tokenSubject, solPrice, monitorState } = createMocks();
      solPrice.getPrice.mockReturnValue(null);
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: 100 });
      await new Promise((resolve) => setTimeout(resolve, 10));

      const published = monitorState.publish.mock.calls[0][0] as Record<string, any>;
      expect(published.data.marketCapSol).toBe(100);
      expect(published.data.marketCapUsd).toBeUndefined();
    });

    it('handles Error exceptions gracefully', async () => {
      const { service, tokenSubject, tokenMetadata, monitorState } = createMocks();
      tokenMetadata.fetchFromIpfs.mockRejectedValue(new Error('IPFS down'));
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(monitorState.publish).not.toHaveBeenCalled();
    });

    it('handles non-Error exceptions gracefully', async () => {
      const { service, tokenSubject, tokenMetadata, monitorState } = createMocks();
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      tokenMetadata.fetchFromIpfs.mockRejectedValue('raw string');
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(monitorState.publish).not.toHaveBeenCalled();
    });

    it('logs community when twitterHandle is null', async () => {
      const { service, tokenSubject, filterService } = createMocks();
      filterService.tryBuild.mockReturnValue(mockFeedToken({ twitterHandle: null }));
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  });

  describe('buildDedupKey', () => {
    it('normalizes URLs to domain-based keys', async () => {
      const { service, tokenSubject, valkey } = createMocks();
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(valkey.setNx).toHaveBeenCalledWith('monitor:seen:test.com', true, expect.any(Number));
    });

    it('falls back to lowercase URL when parsing fails', async () => {
      const { service, tokenSubject, filterService, valkey } = createMocks();
      filterService.tryBuild.mockReturnValue(mockFeedToken({ websiteUrl: '://broken[url' }));
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(valkey.setNx).toHaveBeenCalledWith('monitor:seen:://broken[url', true, expect.any(Number));
    });
  });

  describe('stats broadcast', () => {
    it('broadcasts stats after throttle delay', async () => {
      jest.useFakeTimers();
      const { service, tokenSubject, monitorState } = createMocks();
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await jest.advanceTimersByTimeAsync(1100);

      expect(monitorState.publish).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'stats' }),
      );
      jest.useRealTimers();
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
    });
  });
});
