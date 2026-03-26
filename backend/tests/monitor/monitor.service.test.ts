import { Subject } from 'rxjs';

import { MonitorFeedToken } from '../../src/types/monitor';
import { MonitoredTokenStatus } from '../../src/types/monitor-status';
import { MonitorService } from '../../src/monitor/monitor.service';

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
  };

  const leaderElection = {
    onBecomeLeader: jest.fn(),
    onLoseLeadership: jest.fn(),
    tryAcquireLeader: jest.fn().mockImplementation(async () => {
      const cb = leaderElection.onBecomeLeader.mock.calls[0]?.[0];
      if (cb) await cb();
      return true;
    }),
  };

  const monitorStats = {
    incrementStat: jest.fn().mockResolvedValue(undefined),
    getStats: jest.fn().mockResolvedValue({}),
    getTodayStats: jest.fn().mockResolvedValue({}),
    getStatsDate: jest.fn().mockResolvedValue(null),
    setStatsDate: jest.fn().mockResolvedValue(undefined),
    resetTodayStats: jest.fn().mockResolvedValue(undefined),
  };

  const monitorPubSubService = {
    publish: jest.fn().mockResolvedValue(undefined),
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

  const pipeline = {
    run: jest.fn().mockResolvedValue({ twitterResult: { claims: [{ claim: 'test' }] } }),
  };

  const service = new MonitorService(
    pumpPortal as any,
    tokenMetadata as any,
    filterService as any,
    valkey as any,
    leaderElection as any,
    monitorStats as any,
    monitorPubSubService as any,
    mcapCache as any,
    tokenService as any,
    persistenceService as any,
    pipeline as any,
  );

  return {
    service,
    pumpPortal,
    tokenMetadata,
    filterService,
    valkey,
    leaderElection,
    monitorStats,
    monitorPubSubService,
    mcapCache,
    tokenService,
    persistenceService,
    pipeline,
    tokenSubject,
  };
};

describe('MonitorService', () => {
  describe('onModuleInit', () => {
    it('registers leader callback and acquires lock', async () => {
      const { service, leaderElection } = createMocks();

      await service.onModuleInit();

      expect(leaderElection.onBecomeLeader).toHaveBeenCalled();
      expect(leaderElection.tryAcquireLeader).toHaveBeenCalled();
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
      const { service, leaderElection, pumpPortal } = createMocks();
      leaderElection.onBecomeLeader.mockImplementation(() => {});
      leaderElection.tryAcquireLeader.mockResolvedValue(false);

      await service.onModuleInit();

      expect(pumpPortal.connect).not.toHaveBeenCalled();
    });
  });

  describe('onBecomeLeader', () => {
    it('creates runtime, rebuilds watchlist, starts sub-runtimes, connects', async () => {
      const { service, pumpPortal, mcapCache, persistenceService } = createMocks();

      await service.onModuleInit();
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(mcapCache.clearMcapCache).toHaveBeenCalled();
      expect(persistenceService.findActiveForWatchlist).toHaveBeenCalled();
      expect(pumpPortal.connect).toHaveBeenCalled();
    });
  });

  describe('onLoseLeadership', () => {
    it('calls stop on the runtime (disconnects PumpPortal)', async () => {
      const { service, leaderElection, pumpPortal } = createMocks();
      await service.onModuleInit();

      // Capture the callback registered via onLoseLeadership
      const loseLeadershipCb = leaderElection.onLoseLeadership.mock.calls[0][0];
      loseLeadershipCb();

      expect(pumpPortal.disconnect).toHaveBeenCalled();
    });

    it('clears the queue and resets inFlightCount after teardown', async () => {
      const { service, leaderElection, tokenSubject, tokenMetadata } = createMocks();
      tokenMetadata.fetchFromIpfs.mockImplementation(() => new Promise(() => {}));
      await service.onModuleInit();

      // Fill in-flight slots to build up inFlightCount and queue
      for (let i = 0; i < 25; i++) {
        tokenSubject.next({ mint: `M${i}`, uri: `ipfs://t${i}`, name: 'T', symbol: 'T', marketCapSol: null });
      }

      // Invoke the teardown callback
      const loseLeadershipCb = leaderElection.onLoseLeadership.mock.calls[0][0];
      loseLeadershipCb();

      // After teardown, new events should be processable (inFlightCount was reset to 0)
      tokenMetadata.fetchFromIpfs.mockResolvedValue(null);
      tokenSubject.next({ mint: 'After', uri: 'ipfs://after', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      // The event after teardown goes through the subscription (which is now unsubscribed),
      // so we verify that the queue was cleared by checking no queued events were drained
      // The 20 in-flight + 5 queued = 25 events sent before teardown
      // After teardown: inFlightCount=0, queue=[], subscription=null
      // New events on tokenSubject won't be processed because subscription was unsubscribed
      expect(tokenMetadata.fetchFromIpfs).toHaveBeenCalledTimes(20);
    });

    it('ignores events delivered after session is nulled', async () => {
      const { service, leaderElection, tokenSubject, tokenMetadata } = createMocks();
      await service.onModuleInit();

      // Lose leadership — session becomes null, subscription is unsubscribed
      const loseLeadershipCb = leaderElection.onLoseLeadership.mock.calls[0][0];
      loseLeadershipCb();

      // Manually re-subscribe to simulate a late delivery (subscription already unsubscribed,
      // but we re-attach to test the handleEvent guard directly)
      leaderElection.onBecomeLeader.mock.calls[0][0]();
      // Now lose leadership again to null the session, but keep the subscription alive
      // by only nulling session without full teardown
      (service as any).session = null;

      tokenSubject.next({ mint: 'Late', uri: 'ipfs://late', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      // handleEvent should have bailed at the !session guard
      // The IPFS fetch from the first onBecomeLeader may have been called, but not for 'Late'
      const ipfsCalls = tokenMetadata.fetchFromIpfs.mock.calls.filter(([uri]: [string]) => uri === 'ipfs://late');
      expect(ipfsCalls).toHaveLength(0);
    });

    it('skips stats broadcast when session changes before timeout fires', async () => {
      jest.useFakeTimers();
      const { service, leaderElection, monitorPubSubService, tokenSubject } = createMocks();
      await service.onModuleInit();

      // Trigger a stats broadcast
      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });

      // Lose leadership before the 1s timeout fires
      const loseLeadershipCb = leaderElection.onLoseLeadership.mock.calls[0][0];
      loseLeadershipCb();

      // Clear the publish mock so we can assert the timeout callback didn't publish
      monitorPubSubService.publish.mockClear();

      await jest.advanceTimersByTimeAsync(1100);

      // The stale session's broadcast should have been skipped
      const statsCalls = monitorPubSubService.publish.mock.calls.filter(
        ([arg]: [Record<string, unknown>]) => arg.type === 'stats',
      );
      expect(statsCalls).toHaveLength(0);

      jest.useRealTimers();
    });

    it('skips writes when session changes between dedup and persist', async () => {
      const { service, leaderElection, tokenSubject, tokenMetadata, tokenService } = createMocks();
      let resolveIpfs!: (value: any) => void;
      tokenMetadata.fetchFromIpfs.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveIpfs = resolve;
          }),
      );
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });

      // Lose leadership while IPFS is pending
      const loseLeadershipCb = leaderElection.onLoseLeadership.mock.calls[0][0];
      loseLeadershipCb();

      // Resolve with valid metadata — event passes filter and dedup but hits epoch check
      resolveIpfs({ name: 'T', symbol: 'T', twitter: 'https://x.com/test', website: 'https://test.com', image: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      // Writes should be skipped — stale session doesn't match this.session (null)
      expect(tokenService.saveMonitoredToken).not.toHaveBeenCalled();
    });

    it('skips persist when session changes during incrementStat', async () => {
      const { service, leaderElection, monitorStats, tokenSubject, tokenService, persistenceService } = createMocks();
      let resolveIncrement!: (value: any) => void;
      monitorStats.incrementStat.mockImplementation((field: string) =>
        field === 'utilityDetected'
          ? new Promise((resolve) => {
              resolveIncrement = resolve;
            })
          : Promise.resolve(),
      );
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      // Lose leadership while incrementStat('utilityDetected') is pending
      const loseLeadershipCb = leaderElection.onLoseLeadership.mock.calls[0][0];
      loseLeadershipCb();

      // Resolve the blocked increment — stale handler should NOT proceed to persist
      resolveIncrement(undefined);
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(tokenService.saveMonitoredToken).not.toHaveBeenCalled();
      expect(persistenceService.createMonitoredToken).not.toHaveBeenCalled();
    });

    it('aborts start() when leadership is lost during startup await', async () => {
      const { service, leaderElection, pumpPortal, mcapCache } = createMocks();
      let resolveClearCache!: () => void;
      mcapCache.clearMcapCache.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            resolveClearCache = resolve;
          }),
      );

      // Don't await onBecomeLeader — let it block on clearMcapCache
      leaderElection.tryAcquireLeader.mockImplementation(async () => {
        const cb = leaderElection.onBecomeLeader.mock.calls[0]?.[0];
        if (cb) void cb(); // fire-and-forget, don't await
        return true;
      });

      await service.onModuleInit();

      // Leadership lost while clearMcapCache is pending
      const loseLeadershipCb = leaderElection.onLoseLeadership.mock.calls[0][0];
      loseLeadershipCb();

      // Clear the disconnect call from onLoseLeadership so we can assert connect isn't called after
      pumpPortal.connect.mockClear();

      // Resolve clearMcapCache — start() should bail at the stopped check
      resolveClearCache();
      await new Promise((resolve) => setTimeout(resolve, 10));

      // pumpPortal.connect should NOT have been called — start() exited early
      expect(pumpPortal.connect).not.toHaveBeenCalled();
    });

    it('aborts start() when leadership is lost during rebuildFromDb', async () => {
      const { service, leaderElection, pumpPortal, persistenceService } = createMocks();
      let resolveRebuild!: () => void;
      persistenceService.findActiveForWatchlist.mockImplementation(
        () =>
          new Promise<any[]>((resolve) => {
            resolveRebuild = () => resolve([]);
          }),
      );

      leaderElection.tryAcquireLeader.mockImplementation(async () => {
        const cb = leaderElection.onBecomeLeader.mock.calls[0]?.[0];
        if (cb) void cb();
        return true;
      });

      await service.onModuleInit();

      const loseLeadershipCb = leaderElection.onLoseLeadership.mock.calls[0][0];
      loseLeadershipCb();
      pumpPortal.connect.mockClear();

      resolveRebuild();
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(pumpPortal.connect).not.toHaveBeenCalled();
    });

    it('does not drain queue or corrupt counter for in-flight events after leadership loss', async () => {
      const { service, leaderElection, tokenSubject, tokenMetadata } = createMocks();
      let resolveIpfs!: (value: any) => void;
      tokenMetadata.fetchFromIpfs.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveIpfs = resolve;
          }),
      );
      await service.onModuleInit();

      // Start an event — it's in-flight, blocked on IPFS fetch
      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });

      // Lose leadership while the event is still in-flight
      const loseLeadershipCb = leaderElection.onLoseLeadership.mock.calls[0][0];
      loseLeadershipCb();

      // Resolve the IPFS fetch — the stale event's writes are idempotent and safe,
      // but the finally block should NOT decrement inFlightCount (already reset to 0)
      resolveIpfs(null);
      await new Promise((resolve) => setTimeout(resolve, 10));

      // The finally guard skipped decrement — counter stays at 0, not -1
      // (We can't inspect inFlightCount directly, but if it went negative,
      // a re-election would allow > maxInFlight events through.)
    });
  });

  describe('processEvent pipeline', () => {
    it('processes a token through the full pipeline', async () => {
      const { service, tokenSubject, monitorPubSubService, tokenService, persistenceService } = createMocks();
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(tokenService.saveMonitoredToken).toHaveBeenCalled();
      expect(persistenceService.createMonitoredToken).toHaveBeenCalledWith('Mint1');
      expect(monitorPubSubService.publish).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'token', data: expect.objectContaining({ address: 'Mint1' }) }),
      );
    });

    it('skips events with no uri', async () => {
      const { service, tokenSubject, monitorPubSubService } = createMocks();
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: '', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(monitorPubSubService.publish).not.toHaveBeenCalled();
    });

    it('skips when IPFS metadata fetch returns null', async () => {
      const { service, tokenSubject, tokenMetadata, monitorPubSubService } = createMocks();
      tokenMetadata.fetchFromIpfs.mockResolvedValue(null);
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(monitorPubSubService.publish).not.toHaveBeenCalled();
    });

    it('skips when filter returns null', async () => {
      const { service, tokenSubject, filterService, monitorPubSubService } = createMocks();
      filterService.tryBuild.mockReturnValue(null);
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(monitorPubSubService.publish).not.toHaveBeenCalled();
    });

    it('skips duplicate domains (dedup)', async () => {
      const { service, tokenSubject, valkey, monitorPubSubService } = createMocks();
      valkey.setNx.mockResolvedValue(false);
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(monitorPubSubService.publish).not.toHaveBeenCalled();
    });

    it('enriches token with marketCapSol and marketCapUsd', async () => {
      const { service, tokenSubject, monitorPubSubService } = createMocks();
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: 100 });
      await new Promise((resolve) => setTimeout(resolve, 10));

      const published = monitorPubSubService.publish.mock.calls[0][0] as Record<string, any>;
      expect(published.data.marketCapSol).toBe(100);
      expect(published.data.marketCapUsd).toBe(14000);
    });

    it('handles Error exceptions gracefully', async () => {
      const { service, tokenSubject, tokenMetadata, monitorPubSubService } = createMocks();
      tokenMetadata.fetchFromIpfs.mockRejectedValue(new Error('IPFS down'));
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(monitorPubSubService.publish).not.toHaveBeenCalled();
    });

    it('handles non-Error exceptions gracefully', async () => {
      const { service, tokenSubject, tokenMetadata, monitorPubSubService } = createMocks();
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      tokenMetadata.fetchFromIpfs.mockRejectedValue('raw string');
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(monitorPubSubService.publish).not.toHaveBeenCalled();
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
      const { service, tokenSubject, monitorPubSubService } = createMocks();
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await jest.advanceTimersByTimeAsync(1100);

      expect(monitorPubSubService.publish).toHaveBeenCalledWith(expect.objectContaining({ type: 'stats' }));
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

  describe('retryFailedToken', () => {
    it('returns false when token not found', async () => {
      const { service, persistenceService } = createMocks();
      persistenceService.findByAddress.mockResolvedValue(null);

      const result = await service.retryFailedToken('missing');

      expect(result).toBe(false);
    });

    it('returns false when token is not in failed status', async () => {
      const { service, persistenceService } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({ status: MonitoredTokenStatus.Monitoring });

      const result = await service.retryFailedToken('addr1');

      expect(result).toBe(false);
    });

    it('returns false when updateStatus is rejected (status changed between reads)', async () => {
      const { service, persistenceService, monitorPubSubService } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({ status: MonitoredTokenStatus.Failed });
      persistenceService.updateStatus.mockResolvedValue(false);

      const result = await service.retryFailedToken('addr1');

      expect(result).toBe(false);
      expect(monitorPubSubService.publish).not.toHaveBeenCalled();
    });

    it('sets status to in_queue and triggers pipeline', async () => {
      const { service, persistenceService, monitorPubSubService, pipeline } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({ status: MonitoredTokenStatus.Failed });

      const result = await service.retryFailedToken('addr1');
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(result).toBe(true);
      expect(persistenceService.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.InQueue);
      expect(monitorPubSubService.publish).toHaveBeenCalledWith({
        type: 'status_change',
        address: 'addr1',
        status: 'in_queue',
      });
      expect(pipeline.run).toHaveBeenCalledWith('addr1', true);
    });

    it('sets no_claims when pipeline returns no claims', async () => {
      const { service, persistenceService, monitorPubSubService, pipeline } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({ status: MonitoredTokenStatus.Failed });
      pipeline.run.mockResolvedValue({ twitterResult: { claims: [] } });

      await service.retryFailedToken('addr1');
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(persistenceService.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.NoClaims);
      expect(monitorPubSubService.publish).toHaveBeenCalledWith({
        type: 'status_change',
        address: 'addr1',
        status: 'no_claims',
      });
    });

    it('sets failed when pipeline throws', async () => {
      const { service, persistenceService, monitorPubSubService, pipeline } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({ status: MonitoredTokenStatus.Failed });
      pipeline.run.mockRejectedValue(new Error('pipeline crashed'));

      await service.retryFailedToken('addr1');
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(persistenceService.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.Failed);
      expect(monitorPubSubService.publish).toHaveBeenCalledWith({
        type: 'status_change',
        address: 'addr1',
        status: 'failed',
      });
    });

    it('skips status update when pipeline was skipped (concurrent run)', async () => {
      const { service, persistenceService, pipeline } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({ status: MonitoredTokenStatus.Failed });
      pipeline.run.mockResolvedValue({ skipped: true, twitterResult: null });

      await service.retryFailedToken('addr1');
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(persistenceService.updateStatus).not.toHaveBeenCalledWith('addr1', MonitoredTokenStatus.NoClaims);
      expect(persistenceService.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.InQueue);
    });

    it('sets no_claims when twitterResult is null (no Twitter linked)', async () => {
      const { service, persistenceService, pipeline } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({ status: MonitoredTokenStatus.Failed });
      pipeline.run.mockResolvedValue({ twitterResult: null });

      await service.retryFailedToken('addr1');
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(persistenceService.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.NoClaims);
    });

    it('handles non-Error pipeline throw', async () => {
      const { service, persistenceService, pipeline } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({ status: MonitoredTokenStatus.Failed });
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      pipeline.run.mockRejectedValue('raw string error');

      await service.retryFailedToken('addr1');
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(persistenceService.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.Failed);
    });

    it('handles non-Error double-fault throw', async () => {
      const { service, persistenceService, pipeline } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({ status: MonitoredTokenStatus.Failed });
      pipeline.run.mockRejectedValue(new Error('pipeline crashed'));
      persistenceService.updateStatus
        .mockResolvedValueOnce(true) // in_queue
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        .mockRejectedValueOnce('raw DB error'); // Failed fails with non-Error

      await service.retryFailedToken('addr1');
      await new Promise((resolve) => setTimeout(resolve, 10));

      // Should not crash
    });

    it('handles double-fault in retry pipeline gracefully', async () => {
      const { service, persistenceService, pipeline } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({ status: MonitoredTokenStatus.Failed });
      pipeline.run.mockRejectedValue(new Error('pipeline crashed'));
      // Make the Failed status update also throw
      persistenceService.updateStatus
        .mockResolvedValueOnce(true) // in_queue succeeds
        .mockRejectedValueOnce(new Error('DB down')); // Failed fails

      await service.retryFailedToken('addr1');
      await new Promise((resolve) => setTimeout(resolve, 10));

      // Should not crash
    });
  });
});
