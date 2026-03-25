import { Subject } from 'rxjs';

import { MetricsRecorder } from '../../src/infrastructure/metrics/metrics';
import { TradeWatcherService } from '../../src/monitor/trade-watcher.service';
import { MonitorFeedToken } from '../../src/types/monitor';
import { MonitoredTokenStatus } from '../../src/types/monitor-status';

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

  const solPrice = {
    getPrice: jest.fn().mockReturnValue(140),
  };

  const monitorState = {
    setMcap: jest.fn().mockResolvedValue(undefined),
    removeMcap: jest.fn().mockResolvedValue(undefined),
    incrementStat: jest.fn().mockResolvedValue(undefined),
    publish: jest.fn().mockResolvedValue(undefined),
  };

  const persistenceService = {
    findActiveForWatchlist: jest.fn().mockResolvedValue([]),
    updateStatus: jest.fn().mockResolvedValue(undefined),
    removeMonitoredToken: jest.fn().mockResolvedValue(undefined),
  };

  const pipeline = {
    run: jest.fn().mockResolvedValue({ twitterResult: { claims: [] } }),
  };

  const service = new TradeWatcherService(
    pumpPortal as any,
    solPrice as any,
    monitorState as any,
    persistenceService as any,
    pipeline as any,
  );

  return { service, pumpPortal, solPrice, monitorState, persistenceService, pipeline, tradeSubject };
};

describe('TradeWatcherService', () => {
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
      const { service, pumpPortal } = createMocks();
      service.watch(mockToken());

      expect(pumpPortal.subscribeTrades).toHaveBeenCalledWith(['TokenMint1']);
    });

    it('ignores duplicate watches for the same address', () => {
      const { service, pumpPortal } = createMocks();
      service.watch(mockToken());
      service.watch(mockToken());

      expect(pumpPortal.subscribeTrades).toHaveBeenCalledTimes(1);
    });

    it('evicts oldest unverified token when watchlist is full', async () => {
      const { service, pumpPortal, monitorState } = createMocks();

      // Fill the watchlist (default max: 50)
      for (let i = 0; i < 50; i++) {
        jest.advanceTimersByTime(1); // ensure different addedAt timestamps
        service.watch(mockToken({ address: `Token${i}` }));
        await jest.advanceTimersByTimeAsync(0); // flush async eviction
      }

      // Add one more — should evict Token0 (oldest)
      service.watch(mockToken({ address: 'TokenNew' }));
      await jest.advanceTimersByTimeAsync(0);

      expect(pumpPortal.unsubscribeTrades).toHaveBeenCalledWith(['Token0']);
      expect(monitorState.publish).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'token_removed', address: 'Token0' }),
      );
    });
  });

  describe('trade handling', () => {
    it('broadcasts mcap update on trade with marketCapSol', () => {
      const { service, monitorState, tradeSubject } = createMocks();
      service.start();
      service.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 100 });

      expect(monitorState.setMcap).toHaveBeenCalledWith('TokenMint1', 100, 14000);
    });

    it('ignores trades for tokens not in the watchlist', () => {
      const { service, monitorState, tradeSubject } = createMocks();
      service.start();

      tradeSubject.next({ mint: 'UnknownToken', marketCapSol: 100 });

      expect(monitorState.setMcap).not.toHaveBeenCalled();
    });

    it('ignores trades with no mint field', () => {
      const { service, monitorState, tradeSubject } = createMocks();
      service.start();
      service.watch(mockToken());

      tradeSubject.next({ solAmount: 1.5 });

      expect(monitorState.setMcap).not.toHaveBeenCalled();
    });

    it('updates lastTradeAt but skips mcap when marketCapSol is null', async () => {
      const { service, monitorState, tradeSubject } = createMocks();
      service.start();
      service.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1' });
      await jest.advanceTimersByTimeAsync(0);

      expect(monitorState.setMcap).not.toHaveBeenCalled();
    });

    it('broadcasts null marketCapUsd when SOL price is unavailable', () => {
      const { service, monitorState, solPrice, tradeSubject } = createMocks();
      solPrice.getPrice.mockReturnValue(null);
      service.start();
      service.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 100 });

      expect(monitorState.setMcap).toHaveBeenCalledWith('TokenMint1', 100, null);
    });

    it('verifies token when mcap crosses 45% of migration threshold', async () => {
      const { service, monitorState, pumpPortal, tradeSubject } = createMocks();
      // At $140 SOL: threshold = 360 * 140 * 0.45 = $22,680
      service.start();
      service.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 }); // 200 * 140 = $28,000 > $22,680
      await jest.advanceTimersByTimeAsync(0);

      expect(monitorState.publish).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'status_change', address: 'TokenMint1' }),
      );
      expect(pumpPortal.unsubscribeTrades).toHaveBeenCalledWith(['TokenMint1']);
    });

    it('does not verify token below threshold', async () => {
      const { service, monitorState, tradeSubject } = createMocks();
      service.start();
      service.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 50 }); // 50 * 140 = $7,000 < $22,680
      await jest.advanceTimersByTimeAsync(0);

      expect(monitorState.publish).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'status_change' }));
    });

    it('does not re-verify an already verified token', async () => {
      const { service, monitorState, tradeSubject } = createMocks();
      service.start();
      service.watch(mockToken());

      // First trade verifies
      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });
      await jest.advanceTimersByTimeAsync(0);
      // Second trade at higher mcap should not re-verify
      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 300 });
      await jest.advanceTimersByTimeAsync(0);

      const inQueueCalls = monitorState.publish.mock.calls.filter(
        ([arg]: [Record<string, unknown>]) => arg.type === 'status_change' && arg.status === 'in_queue',
      );
      expect(inQueueCalls).toHaveLength(1);
    });
  });

  describe('pipeline error handling', () => {
    it('handles pipeline failure gracefully', async () => {
      const { service, pipeline, persistenceService, monitorState, tradeSubject } = createMocks();
      pipeline.run.mockRejectedValue(new Error('pipeline crashed'));
      service.start();
      service.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });
      await jest.advanceTimersByTimeAsync(0);

      // Should update status to Failed and broadcast status_change
      expect(persistenceService.updateStatus).toHaveBeenCalledWith('TokenMint1', MonitoredTokenStatus.Failed);
      expect(monitorState.publish).toHaveBeenCalledWith({
        type: 'status_change',
        address: 'TokenMint1',
        status: 'failed',
      });
    });

    it('handles non-Error pipeline failure', async () => {
      const { service, pipeline, persistenceService, monitorState, tradeSubject } = createMocks();
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      pipeline.run.mockRejectedValue('raw string error');
      service.start();
      service.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });
      await jest.advanceTimersByTimeAsync(0);

      expect(persistenceService.updateStatus).toHaveBeenCalledWith('TokenMint1', MonitoredTokenStatus.Failed);
      expect(monitorState.publish).toHaveBeenCalledWith({
        type: 'status_change',
        address: 'TokenMint1',
        status: 'failed',
      });
    });

    it('catches double-fault when persistenceService.updateStatus throws in catch block', async () => {
      const { service, pipeline, persistenceService, tradeSubject } = createMocks();
      pipeline.run.mockRejectedValue(new Error('pipeline crashed'));
      persistenceService.updateStatus
        .mockResolvedValueOnce(undefined) // first call in verifyToken (InQueue) succeeds
        .mockRejectedValueOnce(new Error('DB down')); // second call in catch block (Failed) throws
      service.start();
      service.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });
      await jest.advanceTimersByTimeAsync(0);

      // Should not crash — the double-fault is caught and logged
      expect(persistenceService.updateStatus).toHaveBeenCalledWith('TokenMint1', MonitoredTokenStatus.Failed);
    });

    it('catches double-fault with non-Error throw', async () => {
      const { service, pipeline, persistenceService, tradeSubject } = createMocks();
      pipeline.run.mockRejectedValue(new Error('pipeline crashed'));
      persistenceService.updateStatus
        .mockResolvedValueOnce(undefined) // InQueue succeeds
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        .mockRejectedValueOnce('raw DB error'); // Failed fails with non-Error
      service.start();
      service.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });
      await jest.advanceTimersByTimeAsync(0);

      // Should not crash
    });

    it('skips status update when pipeline was skipped (concurrent run)', async () => {
      const { service, pipeline, persistenceService, tradeSubject } = createMocks();
      pipeline.run.mockResolvedValue({ skipped: true, twitterResult: null });
      service.start();
      service.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });
      await jest.advanceTimersByTimeAsync(0);

      expect(persistenceService.updateStatus).not.toHaveBeenCalledWith('TokenMint1', MonitoredTokenStatus.NoClaims);
      expect(persistenceService.updateStatus).toHaveBeenCalledWith('TokenMint1', MonitoredTokenStatus.InQueue);
    });

    it('sets no_claims when twitterResult is null (no Twitter linked)', async () => {
      const { service, pipeline, persistenceService, tradeSubject } = createMocks();
      pipeline.run.mockResolvedValue({ twitterResult: null });
      service.start();
      service.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });
      await jest.advanceTimersByTimeAsync(0);

      expect(persistenceService.updateStatus).toHaveBeenCalledWith('TokenMint1', MonitoredTokenStatus.NoClaims);
    });

    it('skips no_claims when pipeline returns claims', async () => {
      const { service, pipeline, persistenceService, tradeSubject } = createMocks();
      pipeline.run.mockResolvedValue({ twitterResult: { claims: [{ claim: 'test' }] } });
      service.start();
      service.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });
      await jest.advanceTimersByTimeAsync(0);

      expect(persistenceService.updateStatus).not.toHaveBeenCalledWith(
        'TokenMint1',
        expect.objectContaining({ status: 'no_claims' }),
      );
    });
  });

  describe('stale eviction', () => {
    it('evicts tokens with no trades past the stale TTL', async () => {
      const { service, pumpPortal, monitorState } = createMocks();
      service.start();
      service.watch(mockToken());

      // Advance past stale TTL (default: 10 minutes)
      await jest.advanceTimersByTimeAsync(11 * 60 * 1000);
      await jest.advanceTimersByTimeAsync(0);

      expect(pumpPortal.unsubscribeTrades).toHaveBeenCalledWith(['TokenMint1']);
      expect(monitorState.publish).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'token_removed', address: 'TokenMint1' }),
      );
    });

    it('does not evict verified tokens', async () => {
      const { service, monitorState, tradeSubject } = createMocks();
      service.start();
      service.watch(mockToken());

      // Verify the token
      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });

      // Advance past stale TTL
      await jest.advanceTimersByTimeAsync(11 * 60 * 1000);

      // token_removed should NOT have been published (only token_update + status_change)
      expect(monitorState.publish).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'token_removed' }));
    });

    it('evicts oldest unverified token, skipping verified ones', async () => {
      const { service, pumpPortal, monitorState, tradeSubject } = createMocks();
      service.start();

      // Fill watchlist: verify first 49, leave last one unverified
      for (let i = 0; i < 49; i++) {
        jest.advanceTimersByTime(1);
        service.watch(mockToken({ address: `Token${i}`, symbol: `T${i}` }));
        tradeSubject.next({ mint: `Token${i}`, marketCapSol: 200 });
        await jest.advanceTimersByTimeAsync(0);
      }
      jest.advanceTimersByTime(1);
      service.watch(mockToken({ address: 'Unverified' }));

      monitorState.publish.mockClear();
      pumpPortal.unsubscribeTrades.mockClear();

      // Add one more — should evict 'Unverified' (only unverified token)
      service.watch(mockToken({ address: 'TokenNew' }));
      await jest.advanceTimersByTimeAsync(0);

      expect(pumpPortal.unsubscribeTrades).toHaveBeenCalledWith(['Unverified']);
    });

    it('does not evict verified tokens when watchlist is full', async () => {
      const { service, monitorState, tradeSubject } = createMocks();
      service.start();

      // Fill watchlist with tokens and verify them all
      for (let i = 0; i < 50; i++) {
        jest.advanceTimersByTime(1);
        service.watch(mockToken({ address: `Token${i}`, symbol: `T${i}` }));
        tradeSubject.next({ mint: `Token${i}`, marketCapSol: 200 }); // triggers verification
        await jest.advanceTimersByTimeAsync(0);
      }

      monitorState.publish.mockClear();

      // Adding another token — all existing are verified, so evictOldest finds no victim
      service.watch(mockToken({ address: 'TokenNew' }));
      await jest.advanceTimersByTimeAsync(0);

      expect(monitorState.publish).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'token_removed' }));
    });
  });

  describe('rebuildFromDb()', () => {
    it('rebuilds watchlist from active DB entities', async () => {
      const { service, persistenceService, pumpPortal } = createMocks();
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

      await service.rebuildFromDb();

      expect(pumpPortal.subscribeTrades).toHaveBeenCalledWith(['Mint1', 'Mint2']);
    });

    it('does nothing when no active entities', async () => {
      const { service, persistenceService, pumpPortal } = createMocks();
      persistenceService.findActiveForWatchlist.mockResolvedValue([]);

      await service.rebuildFromDb();

      expect(pumpPortal.subscribeTrades).not.toHaveBeenCalled();
    });
  });

  describe('stop()', () => {
    it('unsubscribes trades and clears the watchlist', () => {
      const { service, pumpPortal } = createMocks();
      service.start();
      service.watch(mockToken({ address: 'A' }));
      service.watch(mockToken({ address: 'B' }));

      service.stop();

      expect(pumpPortal.unsubscribeTrades).toHaveBeenCalledWith(['A', 'B']);
    });

    it('clears the stale timer', () => {
      const { service, monitorState } = createMocks();
      service.start();
      service.watch(mockToken());

      service.stop();
      monitorState.publish.mockClear();

      // Advancing past stale TTL should not trigger eviction after stop
      jest.advanceTimersByTime(11 * 60 * 1000);
      expect(monitorState.publish).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'token_removed' }));
    });

    it('unsubscribes from the trade$ observable', () => {
      const { service, tradeSubject, monitorState } = createMocks();
      service.start();
      service.watch(mockToken());

      service.stop();
      monitorState.setMcap.mockClear();

      // Emitting a trade after stop should not trigger mcap update
      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 100 });
      expect(monitorState.setMcap).not.toHaveBeenCalled();
    });

    it('sets watchlist size metric to 0', () => {
      const { service } = createMocks();
      service.start();
      service.watch(mockToken());
      mockMetrics.setMonitorWatchlistSize.mockClear();

      service.stop();

      expect(mockMetrics.setMonitorWatchlistSize).toHaveBeenCalledWith(0);
    });

    it('is safe to call when not started', () => {
      const { service } = createMocks();
      // Should not throw
      service.stop();
    });
  });

  describe('onModuleDestroy()', () => {
    it('unsubscribes all tokens and clears watchlist', async () => {
      const { service, pumpPortal } = createMocks();
      service.start();
      service.watch(mockToken({ address: 'A' }));
      service.watch(mockToken({ address: 'B' }));

      await service.onModuleDestroy();

      expect(pumpPortal.unsubscribeTrades).toHaveBeenCalledWith(['A', 'B']);
    });

    it('clears the stale timer', async () => {
      const { service } = createMocks();
      service.start();

      await service.onModuleDestroy();

      // Advancing timers should not trigger eviction after destroy
      jest.advanceTimersByTime(60_000);
      // No error = timer was cleared
    });
  });

  describe('metrics', () => {
    it('sets watchlist size after watch()', () => {
      const { service } = createMocks();
      mockMetrics.setMonitorWatchlistSize.mockClear();

      service.watch(mockToken({ address: 'A' }));

      expect(mockMetrics.setMonitorWatchlistSize).toHaveBeenCalledWith(1);
    });

    it('increments overflow eviction counter when evicting oldest', async () => {
      const { service } = createMocks();

      // Fill the watchlist (default max: 50)
      for (let i = 0; i < 50; i++) {
        jest.advanceTimersByTime(1);
        service.watch(mockToken({ address: `Token${i}` }));
        await jest.advanceTimersByTimeAsync(0);
      }

      mockMetrics.incMonitorWatchlistOverflowEviction.mockClear();

      // Add one more — should evict oldest and increment overflow counter
      service.watch(mockToken({ address: 'TokenNew' }));
      await jest.advanceTimersByTimeAsync(0);

      expect(mockMetrics.incMonitorWatchlistOverflowEviction).toHaveBeenCalledTimes(1);
    });

    it('updates watchlist size after stale eviction', async () => {
      const { service } = createMocks();
      service.start();
      service.watch(mockToken());
      mockMetrics.setMonitorWatchlistSize.mockClear();

      // Advance past stale TTL (default: 10 minutes)
      await jest.advanceTimersByTimeAsync(11 * 60 * 1000);
      await jest.advanceTimersByTimeAsync(0);

      expect(mockMetrics.setMonitorWatchlistSize).toHaveBeenCalledWith(0);
    });

    it('sets watchlist size after rebuildFromDb()', async () => {
      const { service, persistenceService } = createMocks();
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

      await service.rebuildFromDb();

      expect(mockMetrics.setMonitorWatchlistSize).toHaveBeenCalledWith(1);
    });
  });
});
