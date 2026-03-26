import { LeaderElectionService } from '../../src/monitor/leader-election.service';

const createMockClient = () => ({
  set: jest.fn().mockResolvedValue('OK'),
  eval: jest.fn().mockResolvedValue(1),
});

const createMocks = () => {
  const mockClient = createMockClient();

  const valkey = {
    client: mockClient,
  };

  const service = new LeaderElectionService(valkey as any);

  return { service, valkey, mockClient };
};

describe('LeaderElectionService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('leader election', () => {
    it('acquires the leader lock via SET NX', async () => {
      const { service, mockClient } = createMocks();

      const acquired = await service.tryAcquireLeader();

      expect(acquired).toBe(true);
      expect(service.isLeader).toBe(true);
      expect(mockClient.set).toHaveBeenCalledWith('monitor:leader', expect.any(String), 'EX', 30, 'NX');

      await service.onModuleDestroy();
    });

    it('fires onBecomeLeader callback on successful acquisition', async () => {
      const { service } = createMocks();

      const callback = jest.fn();
      service.onBecomeLeader(callback);

      await service.tryAcquireLeader();

      expect(callback).toHaveBeenCalledTimes(1);

      await service.onModuleDestroy();
    });

    it('starts follower poll when lock acquisition fails', async () => {
      const { service, mockClient } = createMocks();

      mockClient.set.mockResolvedValue(null); // NX fails

      const acquired = await service.tryAcquireLeader();

      expect(acquired).toBe(false);
      expect(service.isLeader).toBe(false);

      await service.onModuleDestroy();
    });

    it('fires onLoseLeadership callback when renewLeader detects lock loss', async () => {
      const { service, mockClient } = createMocks();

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

  describe('onModuleDestroy', () => {
    it('cleans up timers and releases leader lock', async () => {
      const { service, mockClient } = createMocks();

      // Acquire leader to start heartbeat
      await service.tryAcquireLeader();

      await service.onModuleDestroy();

      // Leader release script should have been called
      expect(mockClient.eval).toHaveBeenCalled();
    });
  });
});
