import { MonitorStatsService } from '../../src/monitor-infrastructure/monitor-stats.service';

const createMockClient = () => ({
  hgetall: jest.fn().mockResolvedValue({}),
  hincrby: jest.fn().mockResolvedValue(1),
  del: jest.fn().mockResolvedValue(1),
});

const createMocks = () => {
  const mockClient = createMockClient();

  const valkey = {
    client: mockClient,
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue(undefined),
  };

  const service = new MonitorStatsService(valkey as any);

  return { service, valkey, mockClient };
};

describe('MonitorStatsService', () => {
  describe('getStats', () => {
    it('returns parsed hash', async () => {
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

    it('returns zeros for empty hash', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hgetall.mockResolvedValue({});

      const stats = await service.getStats();

      expect(stats).toEqual({ totalLaunched: 0, utilityDetected: 0, verifiedCount: 0, droppedCount: 0 });
    });
  });

  describe('getTodayStats', () => {
    it('reads today hash', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hgetall.mockResolvedValue({ totalLaunched: '10' });

      const stats = await service.getTodayStats();

      expect(stats.totalLaunched).toBe(10);
    });
  });

  describe('incrementStat', () => {
    it('increments both hashes', async () => {
      const { service, mockClient } = createMocks();

      await service.incrementStat('verifiedCount', 2);

      expect(mockClient.hincrby).toHaveBeenCalledTimes(2);
      expect(mockClient.hincrby).toHaveBeenCalledWith('monitor:stats', 'verifiedCount', 2);
      expect(mockClient.hincrby).toHaveBeenCalledWith('monitor:stats:today', 'verifiedCount', 2);
    });
  });

  describe('getStatsDate', () => {
    it('delegates to valkey.get', async () => {
      const { service, valkey } = createMocks();
      valkey.get.mockResolvedValue('2026-03-25');

      const date = await service.getStatsDate();

      expect(date).toBe('2026-03-25');
    });
  });

  describe('setStatsDate', () => {
    it('delegates to valkey.set', async () => {
      const { service, valkey } = createMocks();

      await service.setStatsDate('2026-03-25');

      expect(valkey.set).toHaveBeenCalledWith('monitor:stats:date', '2026-03-25');
    });
  });

  describe('resetTodayStats', () => {
    it('deletes today hash', async () => {
      const { service, mockClient } = createMocks();

      await service.resetTodayStats();

      expect(mockClient.del).toHaveBeenCalledWith('monitor:stats:today');
    });
  });
});
