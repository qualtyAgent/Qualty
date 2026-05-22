// Mock the browser agent orchestrator — avoids pulling in Playwright and browser config
jest.mock('../../src/services/browser-agent/orchestrator', () => ({
  verifyClaims: jest.fn(),
}));

// Mock CONFIG to avoid dotenv side effects
jest.mock('../../src/config', () => ({
  CONFIG: {
    queue: { workerConcurrency: 1 },
    browser: { visible: false, wsEndpoint: 'ws://localhost:3001' },
  },
}));

import { MetricsRecorder } from '../../src/infrastructure/metrics/metrics';
import { MONITOR_BROADCAST_CHANNEL } from '../../src/types/monitor';
import { MonitoredTokenStatus } from '../../src/types/monitor-status';
import { VerificationProcessor } from '../../src/verification/verification.processor';

const createMockJob = (overrides: Record<string, unknown> = {}) => ({
  id: 'job-1',
  data: {
    verificationId: 42,
    tokenAddress: 'TokenMint123',
    websiteUrl: 'https://example.com',
    claims: [
      { id: 1, text: 'Has staking', lanes: ['ui'], platform: 'web' },
      { id: 2, text: 'Has API', lanes: ['api'], platform: 'web' },
    ],
  },
  progress: undefined as unknown,
  attemptsMade: 1,
  opts: { attempts: 3 },
  updateProgress: jest.fn().mockResolvedValue(undefined),
  timestamp: Date.now(),
  processedOn: null as number | null,
  finishedOn: null as number | null,
  ...overrides,
});

const createMocks = () => {
  const mockPublish = jest.fn().mockResolvedValue(1);

  const verificationService = {
    verify: jest.fn().mockResolvedValue({
      verdicts: [{ claimId: 1, status: 'verified' }],
      metadata: { totalTimeMs: 5000 },
    }),
    saveResults: jest.fn().mockResolvedValue(undefined),
    markFailed: jest.fn().mockResolvedValue(undefined),
  };

  const persistenceService = {
    updateStatus: jest.fn().mockResolvedValue(true),
  };

  const valkey = {
    publish: mockPublish,
  };

  const discordWebhook = {
    sendVerificationNotification: jest.fn().mockResolvedValue(undefined),
  };

  const sprinterService = {
    findCached: jest.fn().mockResolvedValue(null),
  };

  const processor = new VerificationProcessor(
    verificationService as any,
    persistenceService as any,
    valkey as any,
    discordWebhook as any,
    sprinterService as any,
  );

  return { processor, verificationService, persistenceService, valkey, mockPublish, discordWebhook, sprinterService };
};

describe('VerificationProcessor', () => {
  const mockMetrics = {
    incJobFailure: jest.fn(),
  };

  beforeEach(() => {
    jest.spyOn(MetricsRecorder, 'getInstance').mockReturnValue(mockMetrics as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    mockMetrics.incJobFailure.mockClear();
  });

  describe('process()', () => {
    it('broadcasts Verifying status on job start', async () => {
      const { processor, persistenceService, mockPublish } = createMocks();
      const job = createMockJob();

      await processor.process(job as any);

      // First call should be Verifying
      expect(persistenceService.updateStatus).toHaveBeenCalledWith('TokenMint123', MonitoredTokenStatus.Verifying);
      expect(mockPublish).toHaveBeenCalledWith(MONITOR_BROADCAST_CHANNEL, {
        type: 'status_change',
        address: 'TokenMint123',
        status: MonitoredTokenStatus.Verifying,
      });
    });

    it('broadcasts VerificationComplete status after results are saved', async () => {
      const { processor, persistenceService, mockPublish } = createMocks();
      const job = createMockJob();

      await processor.process(job as any);

      // Second updateStatus call should be VerificationComplete
      expect(persistenceService.updateStatus).toHaveBeenCalledWith(
        'TokenMint123',
        MonitoredTokenStatus.VerificationComplete,
      );
      expect(mockPublish).toHaveBeenCalledWith(MONITOR_BROADCAST_CHANNEL, {
        type: 'status_change',
        address: 'TokenMint123',
        status: MonitoredTokenStatus.VerificationComplete,
      });
    });

    it('calls verify and saveResults with correct arguments', async () => {
      const { processor, verificationService } = createMocks();
      const job = createMockJob();

      await processor.process(job as any);

      expect(verificationService.verify).toHaveBeenCalledWith(
        'https://example.com',
        job.data.claims,
        'TokenMint123',
        expect.any(Function), // onProgress callback
        'job-1',
      );
      expect(verificationService.saveResults).toHaveBeenCalledWith(42, 'TokenMint123', {
        verdicts: [{ claimId: 1, status: 'verified' }],
        metadata: { totalTimeMs: 5000 },
      });
    });

    it('sends final progress update marking all claims done', async () => {
      const { processor } = createMocks();
      const job = createMockJob();

      await processor.process(job as any);

      expect(job.updateProgress).toHaveBeenCalledWith({
        completedClaims: 2,
        totalClaims: 2,
      });
    });

    it('sends Discord notification for monitor-originated jobs', async () => {
      const { processor, discordWebhook } = createMocks();
      const job = createMockJob({ data: { ...createMockJob().data, notifyDiscord: true } });

      await processor.process(job as any);

      expect(discordWebhook.sendVerificationNotification).toHaveBeenCalledWith(
        'TokenMint123',
        {
          verdicts: [{ claimId: 1, status: 'verified' }],
          metadata: { totalTimeMs: 5000 },
        },
        null,
      );
    });

    it('forwards cached sprinter result to the Discord webhook when available', async () => {
      const { processor, discordWebhook, sprinterService } = createMocks();
      const sprint = {
        checks: [
          { type: 'ca', status: 'match', summary: 'CA found on homepage' },
          { type: 'social_twitter', status: 'match', summary: 'Twitter handle matches' },
        ],
        pagesVisited: ['https://example.com'],
        durationMs: 1500,
        siteUnreachable: false,
        domainCheckResult: null,
      };
      sprinterService.findCached.mockResolvedValue(sprint);

      const job = createMockJob({ data: { ...createMockJob().data, notifyDiscord: true } });

      await processor.process(job as any);

      expect(sprinterService.findCached).toHaveBeenCalledWith('TokenMint123');
      expect(discordWebhook.sendVerificationNotification).toHaveBeenCalledWith(
        'TokenMint123',
        expect.any(Object),
        sprint,
      );
    });

    it('swallows sprinter lookup errors and still sends Discord notification', async () => {
      const { processor, discordWebhook, sprinterService } = createMocks();
      sprinterService.findCached.mockRejectedValue(new Error('valkey down'));

      const job = createMockJob({ data: { ...createMockJob().data, notifyDiscord: true } });

      await processor.process(job as any);

      expect(discordWebhook.sendVerificationNotification).toHaveBeenCalledWith(
        'TokenMint123',
        expect.any(Object),
        null,
      );
    });

    it('skips Discord notification for manual verification jobs', async () => {
      const { processor, discordWebhook } = createMocks();
      const job = createMockJob();

      await processor.process(job as any);

      expect(discordWebhook.sendVerificationNotification).not.toHaveBeenCalled();
    });

    it('skips Discord notification when notifyDiscord is explicitly false', async () => {
      const { processor, discordWebhook } = createMocks();
      const job = createMockJob({ data: { ...createMockJob().data, notifyDiscord: false } });

      await processor.process(job as any);

      expect(discordWebhook.sendVerificationNotification).not.toHaveBeenCalled();
    });
  });

  describe('onFailed()', () => {
    it('sets Failed status on final attempt', async () => {
      const { processor, persistenceService, mockPublish, verificationService } = createMocks();
      const job = createMockJob({ attemptsMade: 3, opts: { attempts: 3 } });

      processor.onFailed(job as any, new Error('browser crashed'));

      expect(mockMetrics.incJobFailure).toHaveBeenCalledWith(true);
      expect(verificationService.markFailed).toHaveBeenCalledWith(42);

      // updateMonitorStatus is fire-and-forget (void) — flush microtasks so the async chain completes
      await Promise.resolve();
      await Promise.resolve();

      expect(persistenceService.updateStatus).toHaveBeenCalledWith('TokenMint123', MonitoredTokenStatus.Failed);
      expect(mockPublish).toHaveBeenCalledWith(MONITOR_BROADCAST_CHANNEL, {
        type: 'status_change',
        address: 'TokenMint123',
        status: MonitoredTokenStatus.Failed,
      });
    });

    it('does NOT set Failed status on non-final attempt', () => {
      const { processor, persistenceService, mockPublish, verificationService } = createMocks();
      const job = createMockJob({ attemptsMade: 1, opts: { attempts: 3 } });

      processor.onFailed(job as any, new Error('transient error'));

      expect(mockMetrics.incJobFailure).toHaveBeenCalledWith(false);
      expect(verificationService.markFailed).not.toHaveBeenCalled();
      expect(persistenceService.updateStatus).not.toHaveBeenCalled();
      expect(mockPublish).not.toHaveBeenCalled();
    });

    it('records metric for every failure regardless of finality', () => {
      const { processor } = createMocks();

      // Non-final
      const job1 = createMockJob({ attemptsMade: 1, opts: { attempts: 3 } });
      processor.onFailed(job1 as any, new Error('err'));
      expect(mockMetrics.incJobFailure).toHaveBeenCalledWith(false);

      mockMetrics.incJobFailure.mockClear();

      // Final
      const job2 = createMockJob({ attemptsMade: 3, opts: { attempts: 3 } });
      processor.onFailed(job2 as any, new Error('err'));
      expect(mockMetrics.incJobFailure).toHaveBeenCalledWith(true);
    });

    it('treats missing opts.attempts as 1 (single attempt = always final)', () => {
      const { processor, verificationService } = createMocks();
      const job = createMockJob({ attemptsMade: 1, opts: {} });

      processor.onFailed(job as any, new Error('err'));

      expect(mockMetrics.incJobFailure).toHaveBeenCalledWith(true);
      expect(verificationService.markFailed).toHaveBeenCalledWith(42);
    });

    it('treats job.finishedOn as terminal even when attemptsMade < attempts (stalled-recovery exhausted)', async () => {
      // BullMQ moves stalled-terminal jobs through `UnrecoverableError`, which skips the `attemptsMade < attempts`
      // retry check inside `moveToFailed`, and so `finishedOn` ends up set on the Job. Detecting that catches the
      // stalled-terminal path without depending on BullMQ's internal failure message wording. Ensure both markFailed
      // and updateMonitorStatus(Failed) fire when finishedOn is set even though attemptsMade is below attempts.
      const { processor, persistenceService, mockPublish, verificationService } = createMocks();
      const job = createMockJob({ attemptsMade: 1, opts: { attempts: 3 }, finishedOn: 1700000000000 });

      processor.onFailed(job as any, new Error('job stalled more than allowable limit'));

      expect(mockMetrics.incJobFailure).toHaveBeenCalledWith(true);
      expect(verificationService.markFailed).toHaveBeenCalledWith(42);

      // updateMonitorStatus is fire-and-forget — flush microtasks
      await Promise.resolve();
      await Promise.resolve();

      expect(persistenceService.updateStatus).toHaveBeenCalledWith('TokenMint123', MonitoredTokenStatus.Failed);
      expect(mockPublish).toHaveBeenCalledWith(MONITOR_BROADCAST_CHANNEL, {
        type: 'status_change',
        address: 'TokenMint123',
        status: MonitoredTokenStatus.Failed,
      });
    });
  });
});
