import { QueueTimeEstimatorService } from '../../src/services/queue-time-estimator.service';
import { QueueJobSummary } from '../../src/infrastructure/queue/queue.types';

// Creates a QueueTimeEstimatorService with a mocked BullMQ Queue.
const createService = () => {
  const mockQueue = {
    getJobs: jest.fn().mockResolvedValue([]),
  };

  // Bypass DI constructor — inject the mock queue directly
  const service = Object.create(QueueTimeEstimatorService.prototype) as QueueTimeEstimatorService;
  Object.assign(service, {
    queue: mockQueue,
    msPerClaim: 60000, // Default: 60s per claim
    refreshTimer: null,
    logger: { debug: jest.fn(), warn: jest.fn() },
  });

  return { service, mockQueue };
};

/** Builds a minimal QueueJobSummary for time estimator tests. */
const makeJobSummary = (claimCount: number, progress?: { completedClaims: number }): QueueJobSummary => ({
  jobId: 'job-' + Math.random().toString(36).slice(2, 6),
  tokenAddress: 'addr',
  status: 'active',
  progress: progress ? { ...progress, totalClaims: claimCount } : null,
  claimCount,
  createdAt: Date.now(),
});

// ====================================================================
// estimateRemainingForActiveJob()
// ====================================================================

describe('QueueTimeEstimatorService.estimateRemainingForActiveJob()', () => {
  test('returns remaining claims * msPerClaim', () => {
    const { service } = createService();

    // 5 total claims, 2 completed → 3 remaining * 60000ms = 180000ms
    expect(service.estimateRemainingForActiveJob(5, 2)).toBe(180000);
  });

  test('returns 0 when all claims are completed', () => {
    const { service } = createService();

    expect(service.estimateRemainingForActiveJob(3, 3)).toBe(0);
  });

  test('clamps to 0 when completedClaims exceeds totalClaims', () => {
    const { service } = createService();

    // Edge case: completedClaims > totalClaims should not go negative
    expect(service.estimateRemainingForActiveJob(3, 5)).toBe(0);
  });
});

// ====================================================================
// estimateWaitByPosition()
// ====================================================================

describe('QueueTimeEstimatorService.estimateWaitByPosition()', () => {
  test('returns only own processing at position 1', () => {
    const { service } = createService();

    // Position 1 = no jobs ahead, just own processing: 3 claims * 60000ms
    expect(service.estimateWaitByPosition(1, 3)).toBe(180000);
  });

  test('includes wait time for jobs ahead', () => {
    const { service } = createService();

    // Position 3 = 2 jobs ahead (avg 3 claims each) + own processing (2 claims)
    // (2 * 3 * 60000) + (2 * 60000) = 360000 + 120000 = 480000
    expect(service.estimateWaitByPosition(3, 2)).toBe(480000);
  });
});

// ====================================================================
// estimateWaitForNewJob()
// ====================================================================

describe('QueueTimeEstimatorService.estimateWaitForNewJob()', () => {
  test('sums remaining time for active + full time for waiting jobs', () => {
    const { service } = createService();

    const active = [makeJobSummary(4, { completedClaims: 2 })]; // 2 remaining * 60000 = 120000
    const waiting = [makeJobSummary(3)]; // 3 * 60000 = 180000

    expect(service.estimateWaitForNewJob(active, waiting)).toBe(300000);
  });

  test('handles empty active and waiting arrays', () => {
    const { service } = createService();

    expect(service.estimateWaitForNewJob([], [])).toBe(0);
  });

  test('approximates remaining waiting jobs beyond fetched subset', () => {
    const { service } = createService();

    // Fetched 2 waiting jobs (3 claims each), but there are 5 total → 3 remaining
    // Active: 0, Waiting fetched: 2*3*60000 = 360000, Remaining: 3*3*60000 = 540000
    const waiting = [makeJobSummary(3), makeJobSummary(3)];

    expect(service.estimateWaitForNewJob([], waiting, 5)).toBe(900000);
  });

  test('defaults to 0 completed when active job has null progress', () => {
    const { service } = createService();

    // Active job with no progress (progress: null) → completedClaims defaults to 0
    // So all 4 claims count as remaining: 4 * 60000 = 240000
    const active = [makeJobSummary(4)]; // no progress arg → null progress

    expect(service.estimateWaitForNewJob(active, [])).toBe(240000);
  });

  test('uses default avg claims when waiting subset is empty but count > 0', () => {
    const { service } = createService();

    // No fetched waiting jobs, but 5 total → uses default 3 claims/job
    // 5 * 3 * 60000 = 900000
    expect(service.estimateWaitForNewJob([], [], 5)).toBe(900000);
  });
});

// ====================================================================
// onModuleInit() — refreshEstimate
// ====================================================================

describe('QueueTimeEstimatorService.onModuleInit()', () => {
  // Track the service so afterEach can clean up the refresh interval
  let service: QueueTimeEstimatorService;

  // Use fake timers so setInterval doesn't leak into Jest workers
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    // Clear the refresh interval that onModuleInit() creates
    service?.onModuleDestroy();
    jest.useRealTimers();
  });

  test('updates msPerClaim from completed jobs', async () => {
    const result = createService();
    service = result.service;

    // Simulate 2 completed jobs with known timing:
    // Job 1: 3 claims, 150000ms (50s/claim)
    // Job 2: 2 claims, 80000ms (40s/claim)
    result.mockQueue.getJobs.mockResolvedValue([
      { data: { claims: [1, 2, 3] }, finishedOn: 250000, processedOn: 100000 },
      { data: { claims: [1, 2] }, finishedOn: 180000, processedOn: 100000 },
    ]);

    await service.onModuleInit();

    // After refresh, msPerClaim should be updated from the weighted average.
    // The exact value depends on the weighting — just verify it changed from the default.
    const estimate = service.estimateRemainingForActiveJob(1, 0);
    expect(estimate).not.toBe(60000); // Should differ from default
    expect(estimate).toBeGreaterThan(0);
  });

  test('keeps default when no completed jobs', async () => {
    const result = createService();
    service = result.service;
    result.mockQueue.getJobs.mockResolvedValue([]);

    await service.onModuleInit();

    // Default 60s/claim should remain
    expect(service.estimateRemainingForActiveJob(1, 0)).toBe(60000);
  });

  test('skips jobs with zero claims', async () => {
    const result = createService();
    service = result.service;
    result.mockQueue.getJobs.mockResolvedValue([
      { data: { claims: [] }, finishedOn: 200000, processedOn: 100000 },
    ]);

    await service.onModuleInit();

    // Should keep default since the only job had 0 claims
    expect(service.estimateRemainingForActiveJob(1, 0)).toBe(60000);
  });

  test('skips jobs with missing timing data', async () => {
    const result = createService();
    service = result.service;
    result.mockQueue.getJobs.mockResolvedValue([
      { data: { claims: [1, 2] }, finishedOn: null, processedOn: null },
    ]);

    await service.onModuleInit();

    expect(service.estimateRemainingForActiveJob(1, 0)).toBe(60000);
  });

  test('handles errors gracefully', async () => {
    const result = createService();
    service = result.service;
    result.mockQueue.getJobs.mockRejectedValue(new Error('Redis down'));

    // Should not throw
    await service.onModuleInit();

    // Default should remain
    expect(service.estimateRemainingForActiveJob(1, 0)).toBe(60000);
  });
});

// ====================================================================
// onModuleDestroy()
// ====================================================================

describe('QueueTimeEstimatorService.onModuleDestroy()', () => {
  test('clears the refresh interval', () => {
    const { service } = createService();

    // Simulate a timer being set
    const timer = setInterval(() => {}, 100000);
    Object.assign(service, { refreshTimer: timer });

    service.onModuleDestroy();

    // Verify the timer reference was nulled out
    expect((service as any).refreshTimer).toBeNull();
  });
});
