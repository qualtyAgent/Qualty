import { MonitorApiService } from '../../src/monitor-api/monitor-api.service';
import { MonitoredTokenStatus } from '../../src/types/monitor-status';
import { VerificationPipelineResult } from '../../src/types/verification-pipeline';

const createMocks = () => {
  const persistenceService = {
    findByAddress: jest.fn(),
    updateStatus: jest.fn().mockResolvedValue(true),
  };

  const monitorPubSubService = {
    publish: jest.fn().mockResolvedValue(undefined),
  };

  const verificationPipelineService = {
    run: jest.fn(),
  };

  const service = new MonitorApiService(
    persistenceService as any,
    monitorPubSubService as any,
    verificationPipelineService as any,
  );

  return { service, persistenceService, monitorPubSubService, verificationPipelineService };
};

const basePipelineResult: VerificationPipelineResult = {
  domainCheckResult: null,
  twitterResult: { claims: [{ text: 'some claim' }] } as any,
  verificationResult: null,
  cacheStatus: 'fresh',
};

describe('MonitorApiService', () => {
  describe('retryFailedToken()', () => {
    it('returns false when token not found', async () => {
      const { service, persistenceService } = createMocks();
      persistenceService.findByAddress.mockResolvedValue(null);

      const result = await service.retryFailedToken('addr1');

      expect(result).toBe(false);
      expect(persistenceService.updateStatus).not.toHaveBeenCalled();
    });

    it('returns false when status is not Failed or TriggerFailed', async () => {
      const { service, persistenceService } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({
        address: 'addr1',
        status: MonitoredTokenStatus.Monitoring,
      });

      const result = await service.retryFailedToken('addr1');

      expect(result).toBe(false);
      expect(persistenceService.updateStatus).not.toHaveBeenCalled();
    });

    it('returns true and triggers pipeline for Failed status', async () => {
      const { service, persistenceService, monitorPubSubService, verificationPipelineService } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({
        address: 'addr1',
        status: MonitoredTokenStatus.Failed,
      });
      verificationPipelineService.run.mockResolvedValue(basePipelineResult);

      const result = await service.retryFailedToken('addr1');

      expect(result).toBe(true);
      expect(persistenceService.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.InQueue);
      expect(monitorPubSubService.publish).toHaveBeenCalledWith({
        type: 'status_change',
        address: 'addr1',
        status: 'in_queue',
      });

      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(persistenceService.updateStatus).toHaveBeenCalledTimes(1);
      expect(monitorPubSubService.publish).toHaveBeenCalledTimes(1);
    });

    it('returns true and triggers pipeline for TriggerFailed status', async () => {
      const { service, persistenceService, monitorPubSubService, verificationPipelineService } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({
        address: 'addr1',
        status: MonitoredTokenStatus.TriggerFailed,
      });
      verificationPipelineService.run.mockResolvedValue(basePipelineResult);

      const result = await service.retryFailedToken('addr1');

      expect(result).toBe(true);
      expect(persistenceService.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.InQueue);
      expect(monitorPubSubService.publish).toHaveBeenCalledWith({
        type: 'status_change',
        address: 'addr1',
        status: 'in_queue',
      });

      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(persistenceService.updateStatus).toHaveBeenCalledTimes(1);
      expect(monitorPubSubService.publish).toHaveBeenCalledTimes(1);
    });

    it('returns true and triggers pipeline for ServiceError status (retry after upstream recovers)', async () => {
      const { service, persistenceService, verificationPipelineService } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({
        address: 'addr1',
        status: MonitoredTokenStatus.ServiceError,
      });
      verificationPipelineService.run.mockResolvedValue(basePipelineResult);

      const result = await service.retryFailedToken('addr1');

      expect(result).toBe(true);
      expect(persistenceService.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.InQueue);
    });

    it('sets ServiceError when pipeline retry surfaces another upstream outage', async () => {
      const { service, persistenceService, monitorPubSubService, verificationPipelineService } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({
        address: 'addr1',
        status: MonitoredTokenStatus.ServiceError,
      });
      verificationPipelineService.run.mockResolvedValue({
        ...basePipelineResult,
        twitterResult: null,
        status: 'service_error',
      });

      await service.retryFailedToken('addr1');
      // Flush microtasks so the fire-and-forget `runRetryPipeline` completes
      // before assertions. setImmediate runs after the current microtask
      // drain, by which point the awaited pipeline-result chain has settled.
      await new Promise((resolve) => setImmediate(resolve));

      expect(persistenceService.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.ServiceError);
      expect(persistenceService.updateStatus).not.toHaveBeenCalledWith('addr1', MonitoredTokenStatus.NoClaims);
      const serviceErrorPublish = monitorPubSubService.publish.mock.calls.find(
        ([msg]: [Record<string, unknown>]) => msg.status === 'service_error',
      );
      expect(serviceErrorPublish).toBeDefined();
    });

    it('returns false when updateStatus returns false', async () => {
      const { service, persistenceService } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({
        address: 'addr1',
        status: MonitoredTokenStatus.Failed,
      });
      persistenceService.updateStatus.mockResolvedValue(false);

      const result = await service.retryFailedToken('addr1');

      expect(result).toBe(false);
    });

    it('sets NoClaims when pipeline returns no claims', async () => {
      const { service, persistenceService, monitorPubSubService, verificationPipelineService } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({
        address: 'addr1',
        status: MonitoredTokenStatus.Failed,
      });
      verificationPipelineService.run.mockResolvedValue({
        ...basePipelineResult,
        twitterResult: { claims: [] },
      });

      await service.retryFailedToken('addr1');

      // Wait for the fire-and-forget pipeline to complete
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(persistenceService.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.NoClaims);
      expect(monitorPubSubService.publish).toHaveBeenCalledWith({
        type: 'status_change',
        address: 'addr1',
        status: 'no_claims',
      });
    });

    it('sets Failed when pipeline throws', async () => {
      const { service, persistenceService, monitorPubSubService, verificationPipelineService } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({
        address: 'addr1',
        status: MonitoredTokenStatus.Failed,
      });
      verificationPipelineService.run.mockRejectedValue(new Error('Pipeline exploded'));

      await service.retryFailedToken('addr1');

      // Wait for the fire-and-forget pipeline to complete
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(persistenceService.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.Failed);
      expect(monitorPubSubService.publish).toHaveBeenCalledWith({
        type: 'status_change',
        address: 'addr1',
        status: 'failed',
      });
    });

    it('skips when pipeline returns skipped result', async () => {
      const { service, persistenceService, monitorPubSubService, verificationPipelineService } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({
        address: 'addr1',
        status: MonitoredTokenStatus.Failed,
      });
      verificationPipelineService.run.mockResolvedValue({
        ...basePipelineResult,
        skipped: true,
      });

      await service.retryFailedToken('addr1');

      // Wait for the fire-and-forget pipeline to complete
      await new Promise((resolve) => setTimeout(resolve, 10));

      // updateStatus called once for InQueue, but NOT for NoClaims or Failed
      expect(persistenceService.updateStatus).toHaveBeenCalledTimes(1);
      expect(persistenceService.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.InQueue);
      expect(monitorPubSubService.publish).toHaveBeenCalledTimes(1);
      expect(monitorPubSubService.publish).toHaveBeenCalledWith({
        type: 'status_change',
        address: 'addr1',
        status: 'in_queue',
      });
    });

    it('catches and logs when updateStatus throws during error handling (Error)', async () => {
      const { service, persistenceService, verificationPipelineService } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({
        address: 'addr1',
        status: MonitoredTokenStatus.Failed,
      });
      verificationPipelineService.run.mockRejectedValue(new Error('Pipeline exploded'));
      // First updateStatus call (InQueue) succeeds, second (Failed) throws
      persistenceService.updateStatus
        .mockResolvedValueOnce(true)
        .mockRejectedValueOnce(new Error('DB connection lost'));

      await service.retryFailedToken('addr1');
      await new Promise((resolve) => setTimeout(resolve, 10));

      // Should not throw — error is caught and logged
      expect(persistenceService.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.Failed);
    });

    it('catches and logs when updateStatus throws during error handling (non-Error)', async () => {
      const { service, persistenceService, verificationPipelineService } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({
        address: 'addr1',
        status: MonitoredTokenStatus.Failed,
      });
      verificationPipelineService.run.mockRejectedValue(new Error('Pipeline exploded'));
      persistenceService.updateStatus
        .mockResolvedValueOnce(true)
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        .mockRejectedValueOnce('raw string error');

      await service.retryFailedToken('addr1');
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(persistenceService.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.Failed);
    });

    it('handles non-Error pipeline rejection', async () => {
      const { service, persistenceService, verificationPipelineService } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({
        address: 'addr1',
        status: MonitoredTokenStatus.Failed,
      });
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      verificationPipelineService.run.mockRejectedValue('raw rejection');

      await service.retryFailedToken('addr1');
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(persistenceService.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.Failed);
    });

    it('sets NoClaims when twitterResult is null', async () => {
      const { service, persistenceService, verificationPipelineService } = createMocks();
      persistenceService.findByAddress.mockResolvedValue({
        address: 'addr1',
        status: MonitoredTokenStatus.Failed,
      });
      verificationPipelineService.run.mockResolvedValue({
        ...basePipelineResult,
        twitterResult: null,
      });

      await service.retryFailedToken('addr1');

      // Wait for the fire-and-forget pipeline to complete
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(persistenceService.updateStatus).toHaveBeenCalledWith('addr1', MonitoredTokenStatus.NoClaims);
    });
  });
});
