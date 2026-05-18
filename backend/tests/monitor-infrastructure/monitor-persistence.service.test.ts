import { MonitorPersistenceService } from '../../src/monitor-infrastructure/monitor-persistence.service';
import { MonitoredTokenStatus } from '../../src/types/monitor-status';

const createMocks = () => {
  const tokenRepo = {
    create: jest.fn().mockResolvedValue(undefined),
    findStatus: jest.fn().mockResolvedValue(null),
    updateStatus: jest.fn().mockResolvedValue(undefined),
    remove: jest.fn().mockResolvedValue(undefined),
    findByAddress: jest.fn().mockResolvedValue(null),
    findPaginated: jest.fn().mockResolvedValue({ items: [], total: 0 }),
    findActiveForWatchlist: jest.fn().mockResolvedValue([]),
  };

  const dailyStatsRepo = {
    upsert: jest.fn().mockResolvedValue(undefined),
  };

  const service = new MonitorPersistenceService(tokenRepo as any, dailyStatsRepo as any);

  return { service, tokenRepo, dailyStatsRepo };
};

describe('MonitorPersistenceService', () => {
  it('delegates createMonitoredToken to tokenRepo.create', async () => {
    const { service, tokenRepo } = createMocks();
    await service.createMonitoredToken('addr1');
    expect(tokenRepo.create).toHaveBeenCalledWith('addr1');
  });

  describe('updateStatus — transition validation', () => {
    it('allows valid transition and delegates to repo', async () => {
      const { service, tokenRepo } = createMocks();
      tokenRepo.findStatus.mockResolvedValue(MonitoredTokenStatus.Monitoring);

      const result = await service.updateStatus('addr1', MonitoredTokenStatus.InQueue);

      expect(result).toBe(true);
      expect(tokenRepo.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.InQueue);
    });

    it('skips update when token is not tracked (no monitor row)', async () => {
      const { service, tokenRepo } = createMocks();
      tokenRepo.findStatus.mockResolvedValue(null);

      const result = await service.updateStatus('addr1', MonitoredTokenStatus.InQueue);

      expect(result).toBe(false);
      expect(tokenRepo.updateStatus).not.toHaveBeenCalled();
    });

    it('rejects invalid transition and does not update', async () => {
      const { service, tokenRepo } = createMocks();
      tokenRepo.findStatus.mockResolvedValue(MonitoredTokenStatus.Monitoring);

      const result = await service.updateStatus('addr1', MonitoredTokenStatus.VerificationComplete);

      expect(result).toBe(false);
      expect(tokenRepo.updateStatus).not.toHaveBeenCalled();
    });

    it('rejects transition from terminal state', async () => {
      const { service, tokenRepo } = createMocks();
      tokenRepo.findStatus.mockResolvedValue(MonitoredTokenStatus.VerificationComplete);

      const result = await service.updateStatus('addr1', MonitoredTokenStatus.Verifying);

      expect(result).toBe(false);
      expect(tokenRepo.updateStatus).not.toHaveBeenCalled();
    });

    it('allows retry from Failed to InQueue', async () => {
      const { service, tokenRepo } = createMocks();
      tokenRepo.findStatus.mockResolvedValue(MonitoredTokenStatus.Failed);

      const result = await service.updateStatus('addr1', MonitoredTokenStatus.InQueue);

      expect(result).toBe(true);
      expect(tokenRepo.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.InQueue);
    });

    it('allows retry from TriggerFailed to InQueue', async () => {
      const { service, tokenRepo } = createMocks();
      tokenRepo.findStatus.mockResolvedValue(MonitoredTokenStatus.TriggerFailed);

      const result = await service.updateStatus('addr1', MonitoredTokenStatus.InQueue);

      expect(result).toBe(true);
      expect(tokenRepo.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.InQueue);
    });

    it('allows retry from NoClaims to InQueue', async () => {
      const { service, tokenRepo } = createMocks();
      tokenRepo.findStatus.mockResolvedValue(MonitoredTokenStatus.NoClaims);

      const result = await service.updateStatus('addr1', MonitoredTokenStatus.InQueue);

      expect(result).toBe(true);
      expect(tokenRepo.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.InQueue);
    });

    it('allows InQueue → ServiceError (upstream outage during stage 2)', async () => {
      const { service, tokenRepo } = createMocks();
      tokenRepo.findStatus.mockResolvedValue(MonitoredTokenStatus.InQueue);

      const result = await service.updateStatus('addr1', MonitoredTokenStatus.ServiceError);

      expect(result).toBe(true);
      expect(tokenRepo.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.ServiceError);
    });

    it('allows retry from ServiceError to InQueue', async () => {
      const { service, tokenRepo } = createMocks();
      tokenRepo.findStatus.mockResolvedValue(MonitoredTokenStatus.ServiceError);

      const result = await service.updateStatus('addr1', MonitoredTokenStatus.InQueue);

      expect(result).toBe(true);
      expect(tokenRepo.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.InQueue);
    });

    // Same-status writes are an idempotent no-op rather than an invalid-transition warning. The terminal write sites
    // in the pipeline (no_claims, service_error, failed) can be re-entered on `?force=true` rescans or partial-failure
    // retries.
    it.each([
      MonitoredTokenStatus.NoClaims,
      MonitoredTokenStatus.ServiceError,
      MonitoredTokenStatus.Failed,
      MonitoredTokenStatus.VerificationComplete,
    ])('silently no-ops when called with the current status (%s → %s)', async (status) => {
      const { service, tokenRepo } = createMocks();
      const warnSpy = jest.spyOn(service['logger'], 'warn').mockImplementation(() => {});
      tokenRepo.findStatus.mockResolvedValue(status);

      const result = await service.updateStatus('addr1', status);

      expect(result).toBe(false);
      expect(tokenRepo.updateStatus).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it.each([
      // Regression guard: ServiceError must NEVER transition directly to NoClaims -
      // that's the exact bug this PR fixes (mis-bucketing outages as "no claims").
      [MonitoredTokenStatus.ServiceError, MonitoredTokenStatus.NoClaims],
      [MonitoredTokenStatus.ServiceError, MonitoredTokenStatus.Verifying],
      [MonitoredTokenStatus.ServiceError, MonitoredTokenStatus.ServiceError],
      [MonitoredTokenStatus.ServiceError, MonitoredTokenStatus.VerificationComplete],
      // ServiceError can only originate from InQueue (stage 2 detects the 402).
      [MonitoredTokenStatus.Verifying, MonitoredTokenStatus.ServiceError],
      [MonitoredTokenStatus.Monitoring, MonitoredTokenStatus.ServiceError],
    ])('rejects %s → %s', async (from, to) => {
      const { service, tokenRepo } = createMocks();
      tokenRepo.findStatus.mockResolvedValue(from);

      const result = await service.updateStatus('addr1', to);

      expect(result).toBe(false);
      expect(tokenRepo.updateStatus).not.toHaveBeenCalled();
    });

    it.each([
      [MonitoredTokenStatus.Monitoring, MonitoredTokenStatus.InQueue],
      [MonitoredTokenStatus.Monitoring, MonitoredTokenStatus.Failed],
      [MonitoredTokenStatus.InQueue, MonitoredTokenStatus.Verifying],
      [MonitoredTokenStatus.InQueue, MonitoredTokenStatus.NoClaims],
      [MonitoredTokenStatus.InQueue, MonitoredTokenStatus.Failed],
      [MonitoredTokenStatus.Verifying, MonitoredTokenStatus.VerificationComplete],
      [MonitoredTokenStatus.InQueue, MonitoredTokenStatus.TriggerFailed],
      [MonitoredTokenStatus.Verifying, MonitoredTokenStatus.Failed],
      [MonitoredTokenStatus.Failed, MonitoredTokenStatus.InQueue],
      [MonitoredTokenStatus.NoClaims, MonitoredTokenStatus.InQueue],
      [MonitoredTokenStatus.TriggerFailed, MonitoredTokenStatus.InQueue],
      [MonitoredTokenStatus.TriggerFailed, MonitoredTokenStatus.Verifying],
      [MonitoredTokenStatus.TriggerFailed, MonitoredTokenStatus.VerificationComplete],
      [MonitoredTokenStatus.TriggerFailed, MonitoredTokenStatus.NoClaims],
      [MonitoredTokenStatus.TriggerFailed, MonitoredTokenStatus.Failed],
    ])('allows %s → %s', async (from, to) => {
      const { service, tokenRepo } = createMocks();
      tokenRepo.findStatus.mockResolvedValue(from);

      const result = await service.updateStatus('addr1', to);

      expect(result).toBe(true);
      expect(tokenRepo.updateStatus).toHaveBeenCalledWith('addr1', to);
    });
  });

  it('delegates removeMonitoredToken to tokenRepo.remove', async () => {
    const { service, tokenRepo } = createMocks();
    await service.removeMonitoredToken('addr1');
    expect(tokenRepo.remove).toHaveBeenCalledWith('addr1');
  });

  it('delegates findByAddress to tokenRepo.findByAddress', async () => {
    const { service, tokenRepo } = createMocks();
    const fakeRow = { address: 'addr1', status: 'monitoring' };
    tokenRepo.findByAddress.mockResolvedValue(fakeRow);

    const result = await service.findByAddress('addr1');
    expect(result).toBe(fakeRow);
  });

  it('delegates findPaginated to tokenRepo.findPaginated', async () => {
    const { service, tokenRepo } = createMocks();
    const fakeResult = { items: [{ address: 'a' }], total: 1 };
    tokenRepo.findPaginated.mockResolvedValue(fakeResult);

    const filter = { status: [MonitoredTokenStatus.Monitoring], search: 'bonk' };
    const result = await service.findPaginated({ page: 0, limit: 20 }, filter);
    expect(result).toBe(fakeResult);
    expect(tokenRepo.findPaginated).toHaveBeenCalledWith({ page: 0, limit: 20 }, filter);
  });

  it('delegates findActiveForWatchlist to tokenRepo.findActiveForWatchlist', async () => {
    const { service, tokenRepo } = createMocks();
    const fakeRows = [{ address: 'a' }];
    tokenRepo.findActiveForWatchlist.mockResolvedValue(fakeRows);

    const result = await service.findActiveForWatchlist();
    expect(result).toBe(fakeRows);
  });

  it('delegates upsertDailyStats to dailyStatsRepo.upsert', async () => {
    const { service, dailyStatsRepo } = createMocks();
    const stats = { totalLaunched: 50, utilityDetected: 5, verifiedCount: 2, droppedCount: 3 };

    await service.upsertDailyStats('2026-03-25', stats);
    expect(dailyStatsRepo.upsert).toHaveBeenCalledWith('2026-03-25', stats);
  });
});
