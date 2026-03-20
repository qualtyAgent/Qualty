import { Subject } from 'rxjs';

import { MonitorFeedToken } from '../../src/types/monitor';
import { TradeWatcherService } from '../../src/monitor/trade-watcher.service';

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

const createMocks = () => {
  const tradeSubject = new Subject<Record<string, unknown>>();

  const pumpPortal = {
    trade$: tradeSubject.asObservable(),
    subscribeTrades: jest.fn(),
    unsubscribeTrades: jest.fn(),
  };

  const gateway = {
    broadcastTokenUpdate: jest.fn(),
    broadcastTokenVerified: jest.fn(),
    broadcastTokenRemoved: jest.fn(),
  };

  const solPrice = {
    getPrice: jest.fn().mockReturnValue(140),
  };

  const service = new TradeWatcherService(pumpPortal as any, gateway as any, solPrice as any);

  return { service, pumpPortal, gateway, solPrice, tradeSubject };
};

describe('TradeWatcherService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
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

    it('evicts oldest unverified token when watchlist is full', () => {
      const { service, pumpPortal, gateway } = createMocks();

      // Fill the watchlist (default max: 50)
      for (let i = 0; i < 50; i++) {
        jest.advanceTimersByTime(1); // ensure different addedAt timestamps
        service.watch(mockToken({ address: `Token${i}` }));
      }

      // Add one more — should evict Token0 (oldest)
      service.watch(mockToken({ address: 'TokenNew' }));

      expect(pumpPortal.unsubscribeTrades).toHaveBeenCalledWith(['Token0']);
      expect(gateway.broadcastTokenRemoved).toHaveBeenCalledWith('Token0');
    });
  });

  describe('trade handling', () => {
    it('broadcasts mcap update on trade with marketCapSol', () => {
      const { service, gateway, tradeSubject } = createMocks();
      service.start();
      service.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 100 });

      expect(gateway.broadcastTokenUpdate).toHaveBeenCalledWith('TokenMint1', 100, 14000);
    });

    it('ignores trades for tokens not in the watchlist', () => {
      const { service, gateway, tradeSubject } = createMocks();
      service.start();

      tradeSubject.next({ mint: 'UnknownToken', marketCapSol: 100 });

      expect(gateway.broadcastTokenUpdate).not.toHaveBeenCalled();
    });

    it('ignores trades with no mint field', () => {
      const { service, gateway, tradeSubject } = createMocks();
      service.start();
      service.watch(mockToken());

      tradeSubject.next({ solAmount: 1.5 });

      expect(gateway.broadcastTokenUpdate).not.toHaveBeenCalled();
    });

    it('broadcasts null marketCapUsd when SOL price is unavailable', () => {
      const { service, gateway, solPrice, tradeSubject } = createMocks();
      solPrice.getPrice.mockReturnValue(null);
      service.start();
      service.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 100 });

      expect(gateway.broadcastTokenUpdate).toHaveBeenCalledWith('TokenMint1', 100, null);
    });

    it('verifies token when mcap crosses 45% of migration threshold', () => {
      const { service, gateway, pumpPortal, tradeSubject } = createMocks();
      // At $140 SOL: threshold = 360 * 140 * 0.45 = $22,680
      service.start();
      service.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 }); // 200 * 140 = $28,000 > $22,680

      expect(gateway.broadcastTokenVerified).toHaveBeenCalledWith('TokenMint1');
      expect(pumpPortal.unsubscribeTrades).toHaveBeenCalledWith(['TokenMint1']);
    });

    it('does not verify token below threshold', () => {
      const { service, gateway, tradeSubject } = createMocks();
      service.start();
      service.watch(mockToken());

      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 50 }); // 50 * 140 = $7,000 < $22,680

      expect(gateway.broadcastTokenVerified).not.toHaveBeenCalled();
    });

    it('does not re-verify an already verified token', () => {
      const { service, gateway, tradeSubject } = createMocks();
      service.start();
      service.watch(mockToken());

      // First trade verifies
      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });
      // Second trade at higher mcap should not re-verify
      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 300 });

      expect(gateway.broadcastTokenVerified).toHaveBeenCalledTimes(1);
    });
  });

  describe('stale eviction', () => {
    it('evicts tokens with no trades past the stale TTL', () => {
      const { service, pumpPortal, gateway } = createMocks();
      service.start();
      service.watch(mockToken());

      // Advance past stale TTL (default: 10 minutes)
      jest.advanceTimersByTime(11 * 60 * 1000);

      expect(pumpPortal.unsubscribeTrades).toHaveBeenCalledWith(['TokenMint1']);
      expect(gateway.broadcastTokenRemoved).toHaveBeenCalledWith('TokenMint1');
    });

    it('does not evict verified tokens', () => {
      const { service, gateway, tradeSubject } = createMocks();
      service.start();
      service.watch(mockToken());

      // Verify the token
      tradeSubject.next({ mint: 'TokenMint1', marketCapSol: 200 });

      // Advance past stale TTL
      jest.advanceTimersByTime(11 * 60 * 1000);

      // broadcastTokenRemoved should NOT have been called (only broadcastTokenVerified)
      expect(gateway.broadcastTokenRemoved).not.toHaveBeenCalled();
    });

    it('does not evict verified tokens when watchlist is full', () => {
      const { service, gateway, tradeSubject } = createMocks();
      service.start();

      // Fill watchlist with tokens and verify them all
      for (let i = 0; i < 50; i++) {
        jest.advanceTimersByTime(1);
        service.watch(mockToken({ address: `Token${i}`, symbol: `T${i}` }));
        tradeSubject.next({ mint: `Token${i}`, marketCapSol: 200 }); // triggers verification
      }

      gateway.broadcastTokenRemoved.mockClear();

      // Adding another token — all existing are verified, so evictOldest finds no victim
      service.watch(mockToken({ address: 'TokenNew' }));

      expect(gateway.broadcastTokenRemoved).not.toHaveBeenCalled();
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
});
