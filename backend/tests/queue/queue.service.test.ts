import { QueueService } from '../../src/queue/queue.service';
import { ClaimPlatform } from '../../src/types/claim';
import { createMockQueueTimeEstimatorService, createMockTokenService, mockToken } from '../mocks/factories';

// Creates a QueueService with mocked BullMQ Queue and dependencies.
// The @InjectQueue decorator is just NestJS metadata — passing mocks
// directly to the constructor works the same as DI at runtime.
const createService = () => {
  const mockQueue = {
    add: jest.fn().mockResolvedValue({ id: 'new-job-uuid' }),
    getJobs: jest.fn().mockResolvedValue([]),
    getJob: jest.fn(),
    getWaitingCount: jest.fn().mockResolvedValue(0),
  };

  const tokenService = createMockTokenService();
  const timeEstimator = createMockQueueTimeEstimatorService();

  const service = new QueueService(mockQueue as any, tokenService, timeEstimator);

  return { service, mockQueue, tokenService, timeEstimator };
};

/** Builds a minimal mock BullMQ Job object for testing. */
const makeMockJob = (overrides: Record<string, any> = {}) => ({
  id: 'job-123',
  data: {
    tokenAddress: 'addr123',
    claims: [{ claim: 'Test', passCondition: 'Pass', platform: ClaimPlatform.Web, lanes: ['ui'] }],
    verificationId: 1,
    websiteUrl: 'https://test.com',
  },
  progress: null,
  timestamp: Date.now(),
  finishedOn: undefined,
  getState: jest.fn().mockResolvedValue('active'),
  updateData: jest.fn().mockResolvedValue(undefined),
  ...overrides,
});

// ====================================================================
// enqueueVerification()
// ====================================================================

describe('QueueService.enqueueVerification()', () => {
  test('creates a new job when no existing job for token', async () => {
    const { service, mockQueue } = createService();
    // getJobs returns empty — no existing active/waiting jobs
    mockQueue.getJobs.mockResolvedValue([]);

    const result = await service.enqueueVerification(
      {
        verificationId: 1,
        tokenAddress: 'addr123',
        websiteUrl: 'https://test.com',
        claims: [{ claim: 'Test', passCondition: 'Pass', platform: ClaimPlatform.Web, lanes: ['ui'] }],
      },
      'new-job-uuid',
    );

    expect(result.created).toBe(true);
    expect(result.jobId).toBe('new-job-uuid');
    expect(mockQueue.add).toHaveBeenCalled();
  });

  test('returns existing job ID when active job exists for same token (dedup)', async () => {
    const { service, mockQueue } = createService();
    // Simulate an active job for the same token
    mockQueue.getJobs.mockResolvedValue([makeMockJob({ id: 'existing-job' })]);

    const result = await service.enqueueVerification(
      {
        verificationId: 2,
        tokenAddress: 'addr123',
        websiteUrl: 'https://test.com',
        claims: [{ claim: 'Test', passCondition: 'Pass', platform: ClaimPlatform.Web, lanes: ['ui'] }],
      },
      'new-job-uuid',
    );

    expect(result.created).toBe(false);
    expect(result.jobId).toBe('existing-job');
    expect(mockQueue.add).not.toHaveBeenCalled();
  });

  test('does not mutate notifyDiscord when monitor deduplicates onto manual job', async () => {
    const { service, mockQueue } = createService();
    const existingJob = makeMockJob({ id: 'existing-job', data: { ...makeMockJob().data, notifyDiscord: false } });
    mockQueue.getJobs.mockResolvedValue([existingJob]);

    await service.enqueueVerification(
      {
        verificationId: 2,
        tokenAddress: 'addr123',
        websiteUrl: 'https://test.com',
        claims: [{ claim: 'Test', passCondition: 'Pass', platform: ClaimPlatform.Web, lanes: ['ui'] }],
        notifyDiscord: true,
      },
      'new-job-uuid',
    );

    expect(existingJob.updateData).not.toHaveBeenCalled();
  });

  test('does not mutate notifyDiscord when manual deduplicates onto monitor job', async () => {
    const { service, mockQueue } = createService();
    const existingJob = makeMockJob({ id: 'existing-job', data: { ...makeMockJob().data, notifyDiscord: true } });
    mockQueue.getJobs.mockResolvedValue([existingJob]);

    await service.enqueueVerification(
      {
        verificationId: 2,
        tokenAddress: 'addr123',
        websiteUrl: 'https://test.com',
        claims: [{ claim: 'Test', passCondition: 'Pass', platform: ClaimPlatform.Web, lanes: ['ui'] }],
      },
      'new-job-uuid',
    );

    expect(existingJob.updateData).not.toHaveBeenCalled();
  });
});

// ====================================================================
// getQueueStatus()
// ====================================================================

describe('QueueService.getQueueStatus()', () => {
  test('returns active, waiting, completed arrays with job summaries', async () => {
    const { service, mockQueue, tokenService } = createService();

    const activeJob = makeMockJob({ id: 'active-1' });
    const waitingJob = makeMockJob({ id: 'waiting-1' });
    const completedJob = makeMockJob({ id: 'completed-1', finishedOn: Date.now() });

    // getJobs is called multiple times with different state filters.
    // Promise.all calls them in order: active, waiting, completed
    mockQueue.getJobs
      .mockResolvedValueOnce([activeJob]) // active
      .mockResolvedValueOnce([waitingJob]) // waiting
      .mockResolvedValueOnce([completedJob]); // completed

    mockQueue.getWaitingCount.mockResolvedValue(1);
    tokenService.findCached.mockResolvedValue(mockToken());

    const result = await service.getQueueStatus();

    expect(result.active).toHaveLength(1);
    expect(result.waiting).toHaveLength(1);
    expect(result.completed).toHaveLength(1);
    expect(result.waitingCount).toBe(1);
    expect(typeof result.estimatedWaitMs).toBe('number');
  });
});

// ====================================================================
// getJobStatus()
// ====================================================================

describe('QueueService.getJobStatus()', () => {
  test('returns null when job not found', async () => {
    const { service, mockQueue } = createService();
    mockQueue.getJob.mockResolvedValue(null);

    const result = await service.getJobStatus('nonexistent');

    expect(result).toBeNull();
  });

  test('returns job summary for active job', async () => {
    const { service, mockQueue, tokenService } = createService();
    const job = makeMockJob();
    job.getState.mockResolvedValue('active');
    mockQueue.getJob.mockResolvedValue(job);
    tokenService.findCached.mockResolvedValue(mockToken());

    const result = await service.getJobStatus('job-123');

    expect(result).not.toBeNull();
    expect(result!.status).toBe('active');
    expect(result!.jobId).toBe('job-123');
  });

  test('returns job summary for completed job', async () => {
    const { service, mockQueue, tokenService } = createService();
    const job = makeMockJob({ finishedOn: Date.now() });
    job.getState.mockResolvedValue('completed');
    mockQueue.getJob.mockResolvedValue(job);
    tokenService.findCached.mockResolvedValue(null);

    const result = await service.getJobStatus('job-123');

    expect(result!.status).toBe('completed');
  });

  test('returns job summary for waiting job with queue position', async () => {
    const { service, mockQueue, tokenService } = createService();
    const job = makeMockJob({ id: 'waiting-job' });
    job.getState.mockResolvedValue('waiting');
    mockQueue.getJob.mockResolvedValue(job);
    // getJobs for waiting queue position
    mockQueue.getJobs.mockResolvedValue([makeMockJob({ id: 'first-in-queue' }), makeMockJob({ id: 'waiting-job' })]);
    tokenService.findCached.mockResolvedValue(null);

    const result = await service.getJobStatus('waiting-job');

    expect(result!.status).toBe('waiting');
    expect(result!.queuePosition).toBe(2);
  });

  test('returns undefined queuePosition when waiting job not found in queue list', async () => {
    const { service, mockQueue, tokenService } = createService();
    const job = makeMockJob({ id: 'ghost-job' });
    job.getState.mockResolvedValue('waiting');
    mockQueue.getJob.mockResolvedValue(job);
    // Queue list doesn't include this job (e.g. it moved between the two calls)
    mockQueue.getJobs.mockResolvedValue([makeMockJob({ id: 'other-job' })]);
    tokenService.findCached.mockResolvedValue(null);

    const result = await service.getJobStatus('ghost-job');

    expect(result!.status).toBe('waiting');
    expect(result!.queuePosition).toBeUndefined();
  });

  test('includes estimated time for active job with progress', async () => {
    const { service, mockQueue, tokenService, timeEstimator } = createService();
    const job = makeMockJob({
      progress: { completedClaims: 1, totalClaims: 3 },
    });
    job.getState.mockResolvedValue('active');
    mockQueue.getJob.mockResolvedValue(job);
    tokenService.findCached.mockResolvedValue(null);
    timeEstimator.estimateRemainingForActiveJob.mockReturnValue(120000);

    const result = await service.getJobStatus('job-123');

    expect(result!.status).toBe('active');
    expect(result!.estimatedTimeMs).toBe(120000);
    // Should pass actual completedClaims (1), not the ?? 0 fallback
    expect(timeEstimator.estimateRemainingForActiveJob).toHaveBeenCalledWith(1, 1);
  });

  test('maps failed state to failed status', async () => {
    const { service, mockQueue, tokenService } = createService();
    const job = makeMockJob();
    job.getState.mockResolvedValue('failed');
    mockQueue.getJob.mockResolvedValue(job);
    tokenService.findCached.mockResolvedValue(null);

    const result = await service.getJobStatus('job-123');

    expect(result!.status).toBe('failed');
  });

  test('includes twitter handle when token has twitter URL', async () => {
    const { service, mockQueue, tokenService } = createService();
    const job = makeMockJob();
    job.getState.mockResolvedValue('active');
    mockQueue.getJob.mockResolvedValue(job);
    tokenService.findCached.mockResolvedValue(mockToken({ twitter: 'https://x.com/testhandle' }));

    const result = await service.getJobStatus('job-123');

    expect(result!.twitterHandle).toBe('@testhandle');
  });
});
