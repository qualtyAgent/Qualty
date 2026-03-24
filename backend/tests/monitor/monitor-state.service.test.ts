import { MonitorStateService } from '../../src/monitor/monitor-state.service';
import { MONITOR_BROADCAST_CHANNEL } from '../../src/types/monitor';

// Mock CONFIG before importing the service (module-level read in source)
jest.mock('../../src/config', () => ({
  CONFIG: {
    monitor: { enabled: true },
  },
}));

const mockSubscriber = {
  subscribe: jest.fn().mockResolvedValue(undefined),
  on: jest.fn(),
  unsubscribe: jest.fn().mockResolvedValue(undefined),
  disconnect: jest.fn(),
};

const createMockClient = () => ({
  set: jest.fn().mockResolvedValue('OK'),
  eval: jest.fn().mockResolvedValue(1),
  publish: jest.fn().mockResolvedValue(1),
  hgetall: jest.fn().mockResolvedValue({}),
  hincrby: jest.fn().mockResolvedValue(1),
  hset: jest.fn().mockResolvedValue(1),
  hget: jest.fn().mockResolvedValue(null),
  hmget: jest.fn().mockResolvedValue([]),
  hdel: jest.fn().mockResolvedValue(1),
  del: jest.fn().mockResolvedValue(1),
});

const createMocks = () => {
  const mockClient = createMockClient();

  const valkey = {
    client: mockClient,
    createClient: jest.fn().mockReturnValue(mockSubscriber),
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue(undefined),
    publish: jest.fn().mockResolvedValue(undefined),
  };

  const service = new MonitorStateService(valkey as any);

  return { service, valkey, mockClient };
};

describe('MonitorStateService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockSubscriber.subscribe.mockClear();
    mockSubscriber.on.mockClear();
    mockSubscriber.unsubscribe.mockClear();
    mockSubscriber.disconnect.mockClear();
  });

  afterEach(async () => {
    jest.useRealTimers();
  });

  describe('leader election', () => {
    it('acquires the leader lock via SET NX', async () => {
      const { service, mockClient } = createMocks();
      await service.onModuleInit();

      const acquired = await service.tryAcquireLeader();

      expect(acquired).toBe(true);
      expect(service.isLeader).toBe(true);
      expect(mockClient.set).toHaveBeenCalledWith('monitor:leader', expect.any(String), 'EX', 30, 'NX');

      await service.onModuleDestroy();
    });

    it('fires onBecomeLeader callback on successful acquisition', async () => {
      const { service } = createMocks();
      await service.onModuleInit();

      const callback = jest.fn();
      service.onBecomeLeader(callback);

      await service.tryAcquireLeader();

      expect(callback).toHaveBeenCalledTimes(1);

      await service.onModuleDestroy();
    });

    it('starts follower poll when lock acquisition fails', async () => {
      const { service, mockClient } = createMocks();
      await service.onModuleInit();

      mockClient.set.mockResolvedValue(null); // NX fails

      const acquired = await service.tryAcquireLeader();

      expect(acquired).toBe(false);
      expect(service.isLeader).toBe(false);

      await service.onModuleDestroy();
    });

    it('fires onLoseLeadership callback when renewLeader detects lock loss', async () => {
      const { service, mockClient } = createMocks();
      await service.onModuleInit();

      const loseCallback = jest.fn();
      service.onLoseLeadership(loseCallback);

      // Acquire the lock
      await service.tryAcquireLeader();
      expect(service.isLeader).toBe(true);

      // Simulate the Lua script returning 0 (lock lost)
      mockClient.eval.mockResolvedValue(0);

      // Advance timers to trigger the heartbeat (10s interval)
      await jest.advanceTimersByTimeAsync(10_000);

      expect(loseCallback).toHaveBeenCalledTimes(1);
      expect(service.isLeader).toBe(false);

      await service.onModuleDestroy();
    });

    it('does not crash if onLoseLeadership callback is not registered', async () => {
      const { service, mockClient } = createMocks();
      await service.onModuleInit();

      // Acquire without registering any callback
      await service.tryAcquireLeader();

      // Simulate lock loss
      mockClient.eval.mockResolvedValue(0);

      // Should not throw
      await jest.advanceTimersByTimeAsync(10_000);

      expect(service.isLeader).toBe(false);

      await service.onModuleDestroy();
    });

    it('does not start duplicate heartbeat on double acquisition', async () => {
      const { service, mockClient } = createMocks();
      await service.onModuleInit();

      await service.tryAcquireLeader();
      await service.tryAcquireLeader();

      // Heartbeat runs once per interval, not doubled
      mockClient.eval.mockClear();
      await jest.advanceTimersByTimeAsync(10_000);
      expect(mockClient.eval).toHaveBeenCalledTimes(1);

      await service.onModuleDestroy();
    });

    it('does not start duplicate follower poll on double failure', async () => {
      const { service, mockClient } = createMocks();
      await service.onModuleInit();

      mockClient.set.mockResolvedValue(null); // NX fails

      await service.tryAcquireLeader();
      await service.tryAcquireLeader();

      // Follower poll fires once per interval, not doubled
      mockClient.set.mockClear();
      await jest.advanceTimersByTimeAsync(30_000);
      expect(mockClient.set).toHaveBeenCalledTimes(1);

      await service.onModuleDestroy();
    });

    it('restarts follower polling after lock loss', async () => {
      const { service, mockClient } = createMocks();
      await service.onModuleInit();

      // Acquire the lock
      await service.tryAcquireLeader();
      mockClient.set.mockClear();

      // Simulate lock loss on heartbeat
      mockClient.eval.mockResolvedValue(0);
      await jest.advanceTimersByTimeAsync(10_000);

      expect(service.isLeader).toBe(false);

      // Now the follower poll should attempt to re-acquire after LEADER_LOCK_TTL_SECONDS (30s)
      mockClient.set.mockResolvedValue('OK');
      mockClient.eval.mockResolvedValue(1);
      await jest.advanceTimersByTimeAsync(30_000);

      // tryAcquireLeader should have been called again by the follower poll
      expect(mockClient.set).toHaveBeenCalledWith('monitor:leader', expect.any(String), 'EX', 30, 'NX');
      expect(service.isLeader).toBe(true);

      await service.onModuleDestroy();
    });
  });

  describe('onModuleInit', () => {
    it('subscribes to broadcast channel', async () => {
      const { service } = createMocks();

      await service.onModuleInit();

      expect(mockSubscriber.subscribe).toHaveBeenCalledWith(MONITOR_BROADCAST_CHANNEL);
      expect(mockSubscriber.on).toHaveBeenCalledWith('message', expect.any(Function));

      await service.onModuleDestroy();
    });
  });

  describe('onBroadcast', () => {
    it('invokes callback with parsed JSON on message event', async () => {
      const { service } = createMocks();
      await service.onModuleInit();

      const broadcastCallback = jest.fn();
      service.onBroadcast(broadcastCallback);

      // Get the 'message' handler that was registered
      const messageHandler = mockSubscriber.on.mock.calls.find((c) => c[0] === 'message')![1];

      const event = { type: 'token', address: 'abc123' };
      messageHandler(MONITOR_BROADCAST_CHANNEL, JSON.stringify(event));

      expect(broadcastCallback).toHaveBeenCalledWith(event);

      await service.onModuleDestroy();
    });

    it('skips malformed JSON without crashing', async () => {
      const { service } = createMocks();
      await service.onModuleInit();

      const broadcastCallback = jest.fn();
      service.onBroadcast(broadcastCallback);

      const messageHandler = mockSubscriber.on.mock.calls.find((c) => c[0] === 'message')![1];

      // Should not throw
      messageHandler(MONITOR_BROADCAST_CHANNEL, 'not-valid-json{{{');

      expect(broadcastCallback).not.toHaveBeenCalled();

      await service.onModuleDestroy();
    });
  });

  describe('publish', () => {
    it('publishes event to broadcast channel via valkey.publish', async () => {
      const { service, valkey } = createMocks();

      const event = { type: 'status_change', address: 'abc' };
      await service.publish(event);

      expect(valkey.publish).toHaveBeenCalledWith(MONITOR_BROADCAST_CHANNEL, event);
    });
  });

  describe('stats', () => {
    it('getStats returns parsed hash', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hgetall.mockResolvedValue({
        totalLaunched: '50',
        utilityDetected: '5',
        verifiedCount: '2',
        droppedCount: '3',
      });

      const stats = await service.getStats();

      expect(stats).toEqual({ totalLaunched: 50, utilityDetected: 5, verifiedCount: 2, droppedCount: 3 });
    });

    it('getStats returns zeros for empty hash', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hgetall.mockResolvedValue({});

      const stats = await service.getStats();

      expect(stats).toEqual({ totalLaunched: 0, utilityDetected: 0, verifiedCount: 0, droppedCount: 0 });
    });

    it('getTodayStats reads today hash', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hgetall.mockResolvedValue({ totalLaunched: '10' });

      const stats = await service.getTodayStats();

      expect(stats.totalLaunched).toBe(10);
    });

    it('incrementStat increments both hashes', async () => {
      const { service, mockClient } = createMocks();

      await service.incrementStat('verifiedCount', 2);

      expect(mockClient.hincrby).toHaveBeenCalledTimes(2);
      expect(mockClient.hincrby).toHaveBeenCalledWith('monitor:stats', 'verifiedCount', 2);
      expect(mockClient.hincrby).toHaveBeenCalledWith('monitor:stats:today', 'verifiedCount', 2);
    });

    it('getStatsDate delegates to valkey.get', async () => {
      const { service, valkey } = createMocks();
      valkey.get.mockResolvedValue('2026-03-25');

      const date = await service.getStatsDate();

      expect(date).toBe('2026-03-25');
    });

    it('setStatsDate delegates to valkey.set', async () => {
      const { service, valkey } = createMocks();

      await service.setStatsDate('2026-03-25');

      expect(valkey.set).toHaveBeenCalledWith('monitor:stats:date', '2026-03-25');
    });

    it('resetTodayStats deletes today hash', async () => {
      const { service, mockClient } = createMocks();

      await service.resetTodayStats();

      expect(mockClient.del).toHaveBeenCalledWith('monitor:stats:today');
    });
  });

  describe('mcap cache', () => {
    it('setMcap stores JSON in hash', async () => {
      const { service, mockClient } = createMocks();

      await service.setMcap('addr1', 100, 14000);

      expect(mockClient.hset).toHaveBeenCalledWith(
        'monitor:mcap',
        'addr1',
        JSON.stringify({ marketCapSol: 100, marketCapUsd: 14000 }),
      );
    });

    it('getMcap returns parsed value', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hget.mockResolvedValue(JSON.stringify({ marketCapSol: 100, marketCapUsd: 14000 }));

      const result = await service.getMcap('addr1');

      expect(result).toEqual({ marketCapSol: 100, marketCapUsd: 14000 });
    });

    it('getMcap returns null when key missing', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hget.mockResolvedValue(null);

      const result = await service.getMcap('addr1');

      expect(result).toBeNull();
    });

    it('getMcap returns null on malformed JSON', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hget.mockResolvedValue('not-json{{{');

      const result = await service.getMcap('addr1');

      expect(result).toBeNull();
    });

    it('getMcapBulk returns map of parsed values', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hmget.mockResolvedValue([
        JSON.stringify({ marketCapSol: 100, marketCapUsd: 14000 }),
        null,
        JSON.stringify({ marketCapSol: 200, marketCapUsd: 28000 }),
      ]);

      const result = await service.getMcapBulk(['a', 'b', 'c']);

      expect(result.size).toBe(2);
      expect(result.get('a')).toEqual({ marketCapSol: 100, marketCapUsd: 14000 });
      expect(result.get('c')).toEqual({ marketCapSol: 200, marketCapUsd: 28000 });
    });

    it('getMcapBulk returns empty map for empty input', async () => {
      const { service } = createMocks();

      const result = await service.getMcapBulk([]);

      expect(result.size).toBe(0);
    });

    it('getMcapBulk skips malformed entries', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hmget.mockResolvedValue(['not-json{{{']);

      const result = await service.getMcapBulk(['a']);

      expect(result.size).toBe(0);
    });

    it('removeMcap deletes hash field', async () => {
      const { service, mockClient } = createMocks();

      await service.removeMcap('addr1');

      expect(mockClient.hdel).toHaveBeenCalledWith('monitor:mcap', 'addr1');
    });

    it('clearMcapCache deletes entire hash', async () => {
      const { service, mockClient } = createMocks();

      await service.clearMcapCache();

      expect(mockClient.del).toHaveBeenCalledWith('monitor:mcap');
    });
  });

  describe('enrichWithMcap', () => {
    it('merges mcap data into items', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hmget.mockResolvedValue([JSON.stringify({ marketCapSol: 100, marketCapUsd: 14000 })]);

      const items = [{ address: 'addr1' }] as { address: string; marketCapSol?: number; marketCapUsd?: number }[];
      await service.enrichWithMcap(items);

      expect(items[0].marketCapSol).toBe(100);
      expect(items[0].marketCapUsd).toBe(14000);
    });

    it('skips items without mcap data', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hmget.mockResolvedValue([null]);

      const items = [{ address: 'addr1' }] as { address: string; marketCapSol?: number; marketCapUsd?: number }[];
      await service.enrichWithMcap(items);

      expect(items[0].marketCapSol).toBeUndefined();
      expect(items[0].marketCapUsd).toBeUndefined();
    });

    it('skips null marketCapUsd', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hmget.mockResolvedValue([JSON.stringify({ marketCapSol: 100, marketCapUsd: null })]);

      const items = [{ address: 'addr1' }] as { address: string; marketCapSol?: number; marketCapUsd?: number }[];
      await service.enrichWithMcap(items);

      expect(items[0].marketCapSol).toBe(100);
      expect(items[0].marketCapUsd).toBeUndefined();
    });
  });

  describe('disabled monitor', () => {
    it('skips initialization when monitor is disabled', async () => {
      const { CONFIG } = jest.requireMock('../../src/config') as { CONFIG: { monitor: { enabled: boolean } } };
      const prev = CONFIG.monitor.enabled;
      CONFIG.monitor.enabled = false;

      try {
        const { service, valkey } = createMocks();
        await service.onModuleInit();

        expect(valkey.createClient).not.toHaveBeenCalled();
      } finally {
        CONFIG.monitor.enabled = prev;
      }
    });
  });

  describe('onModuleDestroy', () => {
    it('cleans up timers and subscriber', async () => {
      const { service, mockClient } = createMocks();
      await service.onModuleInit();

      // Acquire leader to start heartbeat
      await service.tryAcquireLeader();

      await service.onModuleDestroy();

      expect(mockSubscriber.unsubscribe).toHaveBeenCalledWith(MONITOR_BROADCAST_CHANNEL);
      expect(mockSubscriber.disconnect).toHaveBeenCalled();
      // Leader release script should have been called
      expect(mockClient.eval).toHaveBeenCalled();
    });
  });
});
