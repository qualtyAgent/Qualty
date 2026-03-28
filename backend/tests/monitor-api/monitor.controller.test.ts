import { BadRequestException } from '@nestjs/common';

import { MonitorApiService } from '../../src/monitor-api/monitor-api.service';
import { MonitorController } from '../../src/monitor-api/monitor.controller';
import { MonitoredTokenStatus } from '../../src/types/monitor-status';

const mockRow = (address: string) => ({
  address,
  status: MonitoredTokenStatus.Monitoring,
  detectedAt: new Date('2026-03-20T12:00:00Z'),
  updatedAt: new Date(),
  token: {
    address,
    symbol: 'TKN',
    name: 'TestToken',
    image: null,
    twitterUrl: 'https://x.com/test',
    twitterHandle: 'test',
    website: 'https://test.com',
  },
});

const createMocks = () => {
  const monitorPersistenceService = {
    findPaginated: jest.fn().mockResolvedValue({ items: [mockRow('mint1')], total: 1 }),
  };

  const monitorStatsService = {
    getStats: jest
      .fn()
      .mockResolvedValue({ totalLaunched: 100, utilityDetected: 10, verifiedCount: 3, droppedCount: 5 }),
    getTodayStats: jest
      .fn()
      .mockResolvedValue({ totalLaunched: 20, utilityDetected: 2, verifiedCount: 1, droppedCount: 1 }),
  };

  const mcapCacheService = {
    withMcap: jest.fn().mockImplementation((items: unknown[]) => Promise.resolve(items)),
  };

  const monitorApiService = {
    retryFailedToken: jest.fn().mockResolvedValue(true),
  } as jest.Mocked<Pick<MonitorApiService, 'retryFailedToken'>>;

  const controller = new MonitorController(
    monitorPersistenceService as any,
    monitorStatsService as any,
    mcapCacheService as any,
    monitorApiService as any,
  );

  return { controller, monitorPersistenceService, monitorStatsService, mcapCacheService, monitorApiService };
};

describe('MonitorController', () => {
  describe('getTokens()', () => {
    it('returns paginated tokens with mcap enrichment', async () => {
      const { controller, monitorPersistenceService, mcapCacheService } = createMocks();

      const result = await controller.getTokens({ page: 0, limit: 20 });

      expect(monitorPersistenceService.findPaginated).toHaveBeenCalledWith({ page: 0, limit: 20 }, undefined);
      expect(mcapCacheService.withMcap).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ address: 'mint1' })]),
      );
      expect(result.items).toHaveLength(1);
      expect(result.total).toBe(1);
      expect(result.page).toBe(0);
      expect(result.limit).toBe(20);
    });

    it('passes status filter when provided', async () => {
      const { controller, monitorPersistenceService } = createMocks();

      await controller.getTokens({ page: 1, limit: 10, status: [MonitoredTokenStatus.Monitoring] });

      expect(monitorPersistenceService.findPaginated).toHaveBeenCalledWith(
        { page: 1, limit: 10 },
        { status: [MonitoredTokenStatus.Monitoring], search: undefined, sortBy: undefined, sortOrder: undefined },
      );
    });

    it('passes multi-status filter', async () => {
      const { controller, monitorPersistenceService } = createMocks();

      await controller.getTokens({
        page: 0,
        limit: 20,
        status: [MonitoredTokenStatus.Failed, MonitoredTokenStatus.VerificationComplete],
      });

      expect(monitorPersistenceService.findPaginated).toHaveBeenCalledWith(
        { page: 0, limit: 20 },
        {
          status: [MonitoredTokenStatus.Failed, MonitoredTokenStatus.VerificationComplete],
          search: undefined,
          sortBy: undefined,
          sortOrder: undefined,
        },
      );
    });

    it('passes search filter', async () => {
      const { controller, monitorPersistenceService } = createMocks();

      await controller.getTokens({ page: 0, limit: 20, search: 'bonk' });

      expect(monitorPersistenceService.findPaginated).toHaveBeenCalledWith(
        { page: 0, limit: 20 },
        { status: undefined, search: 'bonk', sortBy: undefined, sortOrder: undefined },
      );
    });

    it('passes sort params', async () => {
      const { controller, monitorPersistenceService } = createMocks();

      await controller.getTokens({ page: 0, limit: 20, sortBy: 'updatedAt', sortOrder: 'desc' });

      expect(monitorPersistenceService.findPaginated).toHaveBeenCalledWith(
        { page: 0, limit: 20 },
        { status: undefined, search: undefined, sortBy: 'updatedAt', sortOrder: 'desc' },
      );
    });

    it('passes undefined filter when no filter params are provided', async () => {
      const { controller, monitorPersistenceService } = createMocks();

      await controller.getTokens({ page: 0, limit: 20 });

      expect(monitorPersistenceService.findPaginated).toHaveBeenCalledWith({ page: 0, limit: 20 }, undefined);
    });
  });

  describe('retryToken()', () => {
    it('delegates to monitorApiService and returns on success', async () => {
      const { controller, monitorApiService } = createMocks();

      await expect(controller.retryToken({ address: 'addr1' })).resolves.toBeUndefined();
      expect(monitorApiService.retryFailedToken).toHaveBeenCalledWith('addr1');
    });

    it('throws BadRequestException when token not found or not in a retryable status', async () => {
      const { controller, monitorApiService } = createMocks();
      monitorApiService.retryFailedToken.mockResolvedValue(false);

      await expect(controller.retryToken({ address: 'addr1' })).rejects.toThrow(BadRequestException);
    });
  });

  describe('getStats()', () => {
    it('returns combined allTime and today stats', async () => {
      const { controller } = createMocks();

      const result = await controller.getStats();

      expect(result.allTime).toEqual({ totalLaunched: 100, utilityDetected: 10, verifiedCount: 3, droppedCount: 5 });
      expect(result.today).toEqual({ totalLaunched: 20, utilityDetected: 2, verifiedCount: 1, droppedCount: 1 });
    });
  });
});
