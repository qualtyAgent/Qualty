import { Subject } from 'rxjs';

import { MetricsRecorder } from '../../../src/infrastructure/metrics/metrics';
import { PipelineTriggerError } from '../../../src/monitor/monitor-http-client.service';
import { TradeWatcherRuntime } from '../../../src/monitor/runtimes/trade-watcher.runtime';
import { MonitorFeedToken } from '../../../src/types/monitor';
import { MonitoredTokenStatus } from '../../../src/types/monitor-status';

const mockToken = (overrides: Partial<MonitorFeedToken> = {}): MonitorFeedToken => ({
  address: 'TokenMint1',
  symbol: 'TST',
  name: 'TestToken',
  image: null,
  twitterUrl: 'https://x.com/test',
  twitterHandle: 'test',
  websiteUrl: 'https://test.com',
  detectedAt: new Date().toISOString(),
  ...overrides,
});

const mockMetrics = {
  setMonitorWatchlistSize: jest.fn(),
  incMonitorWatchlistOverflowEviction: jest.fn(),
};

const createMocks = () => {
  const tradeSubject = new Subject<Record<string, unknown>>();

  const pumpPortal = {
    trade$: tradeSubject.asObservable(),
    subscribeTrades: jest.fn(),
    unsubscribeTrades: jest.fn(),
  };

  const solPriceRuntime = {
    getPrice: jest.fn().mockReturnValue(140),
  };

  const monitorStatsService = {
    incrementStat: jest.fn().mockResolvedValue(undefined),
  };

  const valkey = {
    publish: jest.fn().mockResolvedValue(undefined),
  };

  const mcapCacheService = {
    setMcap: jest.fn().mockResolvedValue(undefined),
    removeMcap: jest.fn().mockResolvedValue(undefined),
  };

  const persistenceService = {
    findActiveForWatchlist: jest.fn().mockResolvedValue([]),
    updateStatus: jest.fn().mockResolvedValue(true),
    removeMonitoredToken: jest.fn().mockResolvedValue(undefined),
  };

  const monitorHttpClientService = {
    runPipeline: jest.fn().mockResolvedValue({ twitterResult: { claims: [] } }),
  };

  const runtime = new TradeWatcherRuntime(
    pumpPortal as any,
    solPriceRuntime as any,
    monitorStatsService as any,
    valkey as any,
    mcapCacheService as any,
    persistenceService as any,
    monitorHttpClientService as any,
  );

  return {
    runtime,
    pumpPortal,
    solPriceRuntime,
    monitorStatsService,
    valkey,
    mcapCacheService,
    persistenceService,
    monitorHttpClientService,
    tradeSubject,
  };
};

describe('TradeWatcherRuntime', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(MetricsRecorder, 'getInstance').mockReturnValue(mockMetrics as any);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    mockMetrics.setMonitorWatchlistSize.mockClear();
    mockMetrics.incMonitorWatchlistOverflowEviction.mockClear();
  });

  describe('watch()', () => {
    it('subscribes to trades for the token', () => {
      const { runtime, pumpPortal } = createMocks();
      runtime.watch(mockToken());

      expect(pumpPortal.subscribeTrades).toHaveBeenCalledWith(['TokenMint1']);
    });

    it('ignores duplicate watches for the same address', () => {
      const { runtime, pumpPortal } = createMocks();
      runtime.watch(mockToken());
      runtime.watch(mockToken());

      expect(pumpPortal.subscribeTrades).toHaveBeenCalledTimes(1);
    });

    it('evicts oldest unverified token when watchlist is full', async () => {
      const { runtime, pumpPortal, valkey } = createMocks();

      // Fill the watchlist (default max: 50)
      for (let i = 0; i < 50; i++) {
        jest.advanceTimersByTime(1); // ensure different addedAt timestamps
        runtime.watch(mockToken({ address: `Token${i}` }));
        await jest.advanceTimersByTimeAsync(0); // flush async eviction
      }

      // Add one more — should evict Token0 (oldest)
      runtime.watch(mockToken({ address: 'TokenNew' }));
      await jest.advanceTimersByTimeAsync(0);

      expect(pumpPortal.unsubscribeTrades).toHaveBeenCalledWith(['Token0']);
      expect(valkey.publish).toHaveBeenCalledWith(
        'monitor:broadcast',
        expect.objectContaining({ type: 'token_removed', address: 'Token0' }),
      );
    });
  });

  describe('trade handling', () => {
    it('broadcasts mcap update on trade with marketCapSol', () => {
      const { runtime, mcapCacheService, tradeSubject } = createMocks();
      runtime.start();
      runtime.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 100 });

      expect(mcapCacheService.setMcap).toHaveBeenCalledWith('TokenMint1', 100, 14000);
    });

    it('ignores trades for tokens not in the watchlist', () => {
      const { runtime, mcapCacheService, tradeSubject } = createMocks();
      runtime.start();

      tradeSubject.next({ mint: 'UnknownToken', marketCapSol: 100 });

      expect(mcapCacheService.setMcap).not.toHaveBeenCalled();
    });

    it('ignores trades with no mint field', () => {
      const { runtime, mcapCacheService, tradeSubject } = createMocks();
      runtime.start();
      runtime.watch(mockToken());

      tradeSubject.next({ solAmount: 1.5 });

      expect(mcapCacheService.setMcap).not.toHaveBeenCalled();
    });

    it('updates lastTradeAt but skips mcap when marketCapSol is null', async () => {
      const { runtime, mcapCacheService, tradeSubject } = createMocks();
      runtime.start();
      runtime.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1' });
      await jest.advanceTimersByTimeAsync(0);

      expect(mcapCacheService.setMcap).not.toHaveBeenCalled();
    });

    it('broadcasts null marketCapUsd when SOL price is unavailable', () => {
      const { runtime, mcapCacheService, solPriceRuntime, tradeSubject } = createMocks();
      solPriceRuntime.getPrice.mockReturnValue(null);
      runtime.start();
      runtime.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 100 });

      expect(mcapCacheService.setMcap).toHaveBeenCalledWith('TokenMint1', 100, null);
    });

    it('verifies token when mcap crosses 45% of migration threshold', async () => {
      const { runtime, valkey, pumpPortal, tradeSubject, mcapCacheService, monitorStatsService } = createMocks();
      // At $140 SOL: threshold = 360 * 140 * 0.45 = $22,680
      runtime.start();
      runtime.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 }); // 200 * 140 = $28,000 > $22,680
      await jest.advanceTimersByTimeAsync(0);

      expect(valkey.publish).toHaveBeenCalledWith(
        'monitor:broadcast',
        expect.objectContaining({ type: 'status_change', address: 'TokenMint1' }),
      );
      expect(pumpPortal.unsubscribeTrades).toHaveBeenCalledWith(['TokenMint1']);
      expect(mcapCacheService.removeMcap).toHaveBeenCalledWith('TokenMint1');
      expect(monitorStatsService.incrementStat).toHaveBeenCalledWith('verifiedCount');
    });

    it('does not verify token below threshold', async () => {
      const { runtime, valkey, tradeSubject } = createMocks();
      runtime.start();
      runtime.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 50 }); // 50 * 140 = $7,000 < $22,680
      await jest.advanceTimersByTimeAsync(0);

      expect(valkey.publish).not.toHaveBeenCalledWith(
        'monitor:broadcast',
        expect.objectContaining({ type: 'status_change' }),
      );
    });

    it('does not re-verify a token that already crossed the threshold', async () => {
      const { runtime, valkey, tradeSubject } = createMocks();
      runtime.start();
      runtime.watch(mockToken());

      // First trade crosses the threshold
      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });
      await jest.advanceTimersByTimeAsync(0);
      // Second trade at higher mcap should not re-trigger
      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 300 });
      await jest.advanceTimersByTimeAsync(0);

      const inQueueCalls = valkey.publish.mock.calls.filter(
        ([, arg]: [string, Record<string, unknown>]) => arg.type === 'status_change' && arg.status === 'in_queue',
      );
      expect(inQueueCalls).toHaveLength(1);
    });
  });

  describe('pipeline error handling', () => {
    it('handles pipeline failure gracefully (sets failed status)', async () => {
      const { runtime, monitorHttpClientService, persistenceService, valkey, tradeSubject } = createMocks();
      monitorHttpClientService.runPipeline.mockRejectedValue(new Error('pipeline crashed'));
      runtime.start();
      runtime.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });
      await jest.advanceTimersByTimeAsync(0);

      expect(persistenceService.updateStatus).toHaveBeenCalledWith('TokenMint1', MonitoredTokenStatus.Failed);
      expect(valkey.publish).toHaveBeenCalledWith('monitor:broadcast', {
        type: 'status_change',
        address: 'TokenMint1',
        status: 'failed',
      });
    });

    it('sets trigger_failed status on PipelineTriggerError', async () => {
      const { runtime, monitorHttpClientService, persistenceService, valkey, tradeSubject } = createMocks();
      monitorHttpClientService.runPipeline.mockRejectedValue(new PipelineTriggerError('network timeout'));
      runtime.start();
      runtime.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });
      await jest.advanceTimersByTimeAsync(0);

      expect(persistenceService.updateStatus).toHaveBeenCalledWith('TokenMint1', MonitoredTokenStatus.TriggerFailed);
      expect(valkey.publish).toHaveBeenCalledWith('monitor:broadcast', {
        type: 'status_change',
        address: 'TokenMint1',
        status: 'trigger_failed',
      });
    });

    it('handles non-Error pipeline failure', async () => {
      const { runtime, monitorHttpClientService, persistenceService, valkey, tradeSubject } = createMocks();
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      monitorHttpClientService.runPipeline.mockRejectedValue('raw string error');
      runtime.start();
      runtime.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });
      await jest.advanceTimersByTimeAsync(0);

      expect(persistenceService.updateStatus).toHaveBeenCalledWith('TokenMint1', MonitoredTokenStatus.Failed);
      expect(valkey.publish).toHaveBeenCalledWith('monitor:broadcast', {
        type: 'status_change',
        address: 'TokenMint1',
        status: 'failed',
      });
    });

    it('catches double-fault when persistenceService.updateStatus throws in catch block', async () => {
      const { runtime, monitorHttpClientService, persistenceService, tradeSubject } = createMocks();
      monitorHttpClientService.runPipeline.mockRejectedValue(new Error('pipeline crashed'));
      persistenceService.updateStatus
        .mockResolvedValueOnce(true) // first call in verifyToken (InQueue) succeeds
        .mockRejectedValueOnce(new Error('DB down')); // second call in catch block (Failed) throws
      runtime.start();
      runtime.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });
      await jest.advanceTimersByTimeAsync(0);

      // Should not crash — the double-fault is caught and logged
      expect(persistenceService.updateStatus).toHaveBeenCalledWith('TokenMint1', MonitoredTokenStatus.Failed);
    });

    it('catches double-fault with non-Error throw', async () => {
      const { runtime, monitorHttpClientService, persistenceService, tradeSubject } = createMocks();
      monitorHttpClientService.runPipeline.mockRejectedValue(new Error('pipeline crashed'));
      persistenceService.updateStatus
        .mockResolvedValueOnce(true) // InQueue succeeds
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        .mockRejectedValueOnce('raw DB error'); // Failed fails with non-Error
      runtime.start();
      runtime.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });
      await jest.advanceTimersByTimeAsync(0);

      // Should not crash
    });

    it('skips status update when pipeline was skipped (concurrent run)', async () => {
      const { runtime, monitorHttpClientService, persistenceService, valkey, tradeSubject } = createMocks();
      monitorHttpClientService.runPipeline.mockResolvedValue({ skipped: true, twitterResult: null });
      runtime.start();
      runtime.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });
      await jest.advanceTimersByTimeAsync(0);

      expect(persistenceService.updateStatus).not.toHaveBeenCalledWith('TokenMint1', MonitoredTokenStatus.NoClaims);
      expect(persistenceService.updateStatus).toHaveBeenCalledWith('TokenMint1', MonitoredTokenStatus.InQueue);
      const statusPublishes = valkey.publish.mock.calls.filter(
        ([, msg]: [string, Record<string, unknown>]) => msg.type === 'status_change',
      );
      expect(statusPublishes).toEqual([
        [
          'monitor:broadcast',
          {
            type: 'status_change',
            address: 'TokenMint1',
            status: 'in_queue',
          },
        ],
      ]);
    });

    it('sets no_claims when twitterResult is null (no Twitter linked)', async () => {
      const { runtime, monitorHttpClientService, persistenceService, tradeSubject } = createMocks();
      monitorHttpClientService.runPipeline.mockResolvedValue({ twitterResult: null });
      runtime.start();
      runtime.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });
      await jest.advanceTimersByTimeAsync(0);

      expect(persistenceService.updateStatus).toHaveBeenCalledWith('TokenMint1', MonitoredTokenStatus.NoClaims);
    });

    it('sets service_error (NOT no_claims) when pipeline returns status:service_error', async () => {
      const { runtime, monitorHttpClientService, persistenceService, valkey, tradeSubject } = createMocks();
      monitorHttpClientService.runPipeline.mockResolvedValue({ twitterResult: null, status: 'service_error' });
      runtime.start();
      runtime.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });
      await jest.advanceTimersByTimeAsync(0);

      expect(persistenceService.updateStatus).toHaveBeenCalledWith('TokenMint1', MonitoredTokenStatus.ServiceError);
      expect(persistenceService.updateStatus).not.toHaveBeenCalledWith('TokenMint1', MonitoredTokenStatus.NoClaims);
      const statusPublishes = valkey.publish.mock.calls.filter(
        ([, msg]: [string, Record<string, unknown>]) => msg.type === 'status_change' && msg.status === 'service_error',
      );
      expect(statusPublishes).toHaveLength(1);
    });

    it('skips no_claims when pipeline returns claims', async () => {
      const { runtime, monitorHttpClientService, persistenceService, valkey, tradeSubject } = createMocks();
      monitorHttpClientService.runPipeline.mockResolvedValue({ twitterResult: { claims: [{ claim: 'test' }] } });
      runtime.start();
      runtime.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });
      await jest.advanceTimersByTimeAsync(0);

      expect(persistenceService.updateStatus).not.toHaveBeenCalledWith(
        'TokenMint1',
        expect.objectContaining({ status: 'no_claims' }),
      );
      const statusPublishes = valkey.publish.mock.calls.filter(
        ([, msg]: [string, Record<string, unknown>]) => msg.type === 'status_change',
      );
      expect(statusPublishes).toEqual([
        [
          'monitor:broadcast',
          {
            type: 'status_change',
            address: 'TokenMint1',
            status: 'in_queue',
          },
        ],
      ]);
    });
  });

  describe('stale eviction', () => {
    it('evicts tokens with no trades past the stale TTL', async () => {
      const { runtime, pumpPortal, valkey, persistenceService, mcapCacheService, monitorStatsService } = createMocks();
      runtime.start();
      runtime.watch(mockToken());

      // Advance past stale TTL (default: 10 minutes)
      await jest.advanceTimersByTimeAsync(11 * 60 * 1000);
      await jest.advanceTimersByTimeAsync(0);

      expect(pumpPortal.unsubscribeTrades).toHaveBeenCalledWith(['TokenMint1']);
      expect(persistenceService.removeMonitoredToken).toHaveBeenCalledWith('TokenMint1');
      expect(mcapCacheService.removeMcap).toHaveBeenCalledWith('TokenMint1');
      expect(monitorStatsService.incrementStat).toHaveBeenCalledWith('droppedCount');
      expect(valkey.publish).toHaveBeenCalledWith(
        'monitor:broadcast',
        expect.objectContaining({ type: 'token_removed', address: 'TokenMint1' }),
      );
    });

    it('does not evict tokens that already crossed the threshold', async () => {
      const { runtime, valkey, tradeSubject } = createMocks();
      runtime.start();
      runtime.watch(mockToken());

      // Cross the threshold
      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });

      // Advance past stale TTL
      await jest.advanceTimersByTimeAsync(11 * 60 * 1000);

      // token_removed should NOT have been published (only token_update + status_change)
      expect(valkey.publish).not.toHaveBeenCalledWith(
        'monitor:broadcast',
        expect.objectContaining({ type: 'token_removed' }),
      );
    });

    it('evicts oldest token below threshold, skipping threshold-crossed ones', async () => {
      const { runtime, pumpPortal, valkey, persistenceService, mcapCacheService } = createMocks();

      // Fill watchlist with 49 tokens and manually mark them as already having crossed the threshold
      const watchlist = (runtime as any).watchlist as Map<string, { crossedThreshold: boolean }>;
      for (let i = 0; i < 49; i++) {
        jest.advanceTimersByTime(1);
        runtime.watch(mockToken({ address: `Token${i}`, symbol: `T${i}` }));
        watchlist.get(`Token${i}`)!.crossedThreshold = true;
      }

      // Add one token that has not yet crossed the threshold
      jest.advanceTimersByTime(1);
      runtime.watch(mockToken({ address: 'Unverified' }));

      valkey.publish.mockClear();
      pumpPortal.unsubscribeTrades.mockClear();
      persistenceService.removeMonitoredToken.mockClear();
      mcapCacheService.removeMcap.mockClear();

      // Add one more — should evict 'Unverified' (only unverified token)
      runtime.watch(mockToken({ address: 'TokenNew' }));
      await jest.advanceTimersByTimeAsync(0);

      expect(pumpPortal.unsubscribeTrades).toHaveBeenCalledWith(['Unverified']);
      expect(persistenceService.removeMonitoredToken).toHaveBeenCalledWith('Unverified');
      expect(mcapCacheService.removeMcap).toHaveBeenCalledWith('Unverified');
      expect(valkey.publish).toHaveBeenCalledWith(
        'monitor:broadcast',
        expect.objectContaining({ type: 'token_removed', address: 'Unverified' }),
      );
    });

    it('does not evict threshold-crossed tokens when watchlist is full', async () => {
      const { runtime, valkey } = createMocks();

      // Fill watchlist with 50 tokens and manually mark them all as already having crossed the threshold
      const watchlist = (runtime as any).watchlist as Map<string, { crossedThreshold: boolean }>;
      for (let i = 0; i < 50; i++) {
        jest.advanceTimersByTime(1);
        runtime.watch(mockToken({ address: `Token${i}`, symbol: `T${i}` }));
        watchlist.get(`Token${i}`)!.crossedThreshold = true;
      }

      valkey.publish.mockClear();

      // Adding another token — all existing have already crossed the threshold, so evictOldest finds no victim
      runtime.watch(mockToken({ address: 'TokenNew' }));
      await jest.advanceTimersByTimeAsync(0);

      expect(valkey.publish).not.toHaveBeenCalledWith(
        'monitor:broadcast',
        expect.objectContaining({ type: 'token_removed' }),
      );
    });
  });

  describe('rebuildFromDb()', () => {
    it('rebuilds watchlist from active DB entities', async () => {
      const { runtime, persistenceService, pumpPortal } = createMocks();
      const mockEntity = (addr: string, token: Record<string, unknown>) => {
        const detectedAt = new Date();
        return {
          address: addr,
          detectedAt,
          token,
          toFeedToken: () => ({
            address: addr,
            symbol: token.symbol,
            name: token.name,
            image: token.image ?? null,
            twitterUrl: token.twitterUrl ?? null,
            twitterHandle: token.twitterHandle ?? null,
            websiteUrl: token.website ?? '',
            detectedAt: detectedAt.toISOString(),
          }),
        };
      };

      persistenceService.findActiveForWatchlist.mockResolvedValue([
        mockEntity('Mint1', {
          symbol: 'TST',
          name: 'Test',
          image: null,
          twitterUrl: null,
          twitterHandle: null,
          website: 'https://test.com',
        }),
        mockEntity('Mint2', {
          symbol: 'FOO',
          name: 'Foo',
          image: 'img.png',
          twitterUrl: 'https://x.com/foo',
          twitterHandle: 'foo',
          website: null,
        }),
      ]);

      await runtime.rebuildFromDb();

      expect(pumpPortal.subscribeTrades).toHaveBeenCalledWith(['Mint1', 'Mint2']);
    });

    it('does nothing when no active entities', async () => {
      const { runtime, persistenceService, pumpPortal } = createMocks();
      persistenceService.findActiveForWatchlist.mockResolvedValue([]);

      await runtime.rebuildFromDb();

      expect(pumpPortal.subscribeTrades).not.toHaveBeenCalled();
    });
  });

  describe('stop()', () => {
    it('unsubscribes trades and clears the watchlist', () => {
      const { runtime, pumpPortal } = createMocks();
      runtime.start();
      runtime.watch(mockToken({ address: 'A' }));
      runtime.watch(mockToken({ address: 'B' }));

      runtime.stop();

      expect(pumpPortal.unsubscribeTrades).toHaveBeenCalledWith(['A', 'B']);
    });

    it('clears the stale timer', () => {
      const { runtime, valkey } = createMocks();
      runtime.start();
      runtime.watch(mockToken());

      runtime.stop();
      valkey.publish.mockClear();

      // Advancing past stale TTL should not trigger eviction after stop
      jest.advanceTimersByTime(11 * 60 * 1000);
      expect(valkey.publish).not.toHaveBeenCalledWith(
        'monitor:broadcast',
        expect.objectContaining({ type: 'token_removed' }),
      );
    });

    it('unsubscribes from the trade$ observable', () => {
      const { runtime, tradeSubject, mcapCacheService } = createMocks();
      runtime.start();
      runtime.watch(mockToken());

      runtime.stop();
      mcapCacheService.setMcap.mockClear();

      // Emitting a trade after stop should not trigger mcap update
      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 100 });
      expect(mcapCacheService.setMcap).not.toHaveBeenCalled();
    });

    it('sets watchlist size metric to 0', () => {
      const { runtime } = createMocks();
      runtime.start();
      runtime.watch(mockToken());
      mockMetrics.setMonitorWatchlistSize.mockClear();

      runtime.stop();

      expect(mockMetrics.setMonitorWatchlistSize).toHaveBeenCalledWith(0);
    });

    it('is safe to call when not started', () => {
      const { runtime } = createMocks();
      // Should not throw
      runtime.stop();
    });
  });

  describe('metrics', () => {
    it('sets watchlist size after watch()', () => {
      const { runtime } = createMocks();
      mockMetrics.setMonitorWatchlistSize.mockClear();

      runtime.watch(mockToken({ address: 'A' }));

      expect(mockMetrics.setMonitorWatchlistSize).toHaveBeenCalledWith(1);
    });

    it('increments overflow eviction counter when evicting oldest', async () => {
      const { runtime } = createMocks();

      // Fill the watchlist (default max: 50)
      for (let i = 0; i < 50; i++) {
        jest.advanceTimersByTime(1);
        runtime.watch(mockToken({ address: `Token${i}` }));
        await jest.advanceTimersByTimeAsync(0);
      }

      mockMetrics.incMonitorWatchlistOverflowEviction.mockClear();

      // Add one more — should evict oldest and increment overflow counter
      runtime.watch(mockToken({ address: 'TokenNew' }));
      await jest.advanceTimersByTimeAsync(0);

      expect(mockMetrics.incMonitorWatchlistOverflowEviction).toHaveBeenCalledTimes(1);
    });

    it('updates watchlist size after stale eviction', async () => {
      const { runtime } = createMocks();
      runtime.start();
      runtime.watch(mockToken());
      mockMetrics.setMonitorWatchlistSize.mockClear();

      // Advance past stale TTL (default: 10 minutes)
      await jest.advanceTimersByTimeAsync(11 * 60 * 1000);
      await jest.advanceTimersByTimeAsync(0);

      expect(mockMetrics.setMonitorWatchlistSize).toHaveBeenCalledWith(0);
    });

    it('sets watchlist size after rebuildFromDb()', async () => {
      const { runtime, persistenceService } = createMocks();
      const detectedAt = new Date();
      persistenceService.findActiveForWatchlist.mockResolvedValue([
        {
          address: 'Mint1',
          detectedAt,
          token: {
            symbol: 'TST',
            name: 'Test',
            image: null,
            twitterUrl: null,
            twitterHandle: null,
            website: 'https://test.com',
          },
        },
      ]);
      mockMetrics.setMonitorWatchlistSize.mockClear();

      await runtime.rebuildFromDb();

      expect(mockMetrics.setMonitorWatchlistSize).toHaveBeenCalledWith(1);
    });
  });
});
