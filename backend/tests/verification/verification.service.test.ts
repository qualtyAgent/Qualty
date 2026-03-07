import { ClaimPlatform } from '../../src/types/claim';
import { VerificationService } from '../../src/verification/verification.service';
import {
  createMockClaimService,
  createMockLearningService,
  createMockVerificationRepository,
  mockVerificationEntity,
  mockVerificationResult,
} from '../mocks/factories';

// Mock the browser agent orchestrator — we don't want to import Playwright in tests
jest.mock('../../src/services/browser-agent/orchestrator', () => ({
  verifyClaims: jest.fn().mockResolvedValue({
    verdicts: [{ claim: 'Test claim', status: 'verified', evidence: 'Worked' }],
    metadata: { stepsUsed: 5, totalTimeMs: 3000, runId: 'run-mock', apiCost: 0.01, llmCalls: 3 },
  }),
}));

describe('VerificationService', () => {
  const createService = () => {
    const verificationRepository = createMockVerificationRepository();
    const claimService = createMockClaimService();
    const learningService = createMockLearningService();

    // Mock LangfuseClientService — tracing is disabled in tests
    const langfuseClientService = { getClient: () => null } as any;

    const service = new VerificationService(
      verificationRepository,
      claimService,
      learningService,
      langfuseClientService,
    );

    return { service, verificationRepository, claimService, learningService };
  };

  // Suppress logger output during tests
  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ============================
  // findLatest()
  // ============================

  describe('findLatest()', () => {
    test('delegates to verificationRepository.findLatestByAddress', async () => {
      const { service, verificationRepository } = createService();
      const entity = mockVerificationEntity();
      verificationRepository.findLatestByAddress.mockResolvedValue(entity);

      const result = await service.findLatest('addr123');

      expect(result).toBe(entity);
      expect(verificationRepository.findLatestByAddress).toHaveBeenCalledWith('addr123');
    });
  });

  // ============================
  // createRun()
  // ============================

  describe('createRun()', () => {
    test('delegates to verificationRepository.createForToken', async () => {
      const { service, verificationRepository } = createService();
      const entity = mockVerificationEntity({ id: 42 });
      verificationRepository.createForToken.mockResolvedValue(entity);

      const input = { address: 'addr123', tweetsUsed: ['tweet1'], cost: null };
      const result = await service.createRun(input);

      expect(result).toBe(entity);
      expect(verificationRepository.createForToken).toHaveBeenCalledWith(input);
    });
  });

  // ============================
  // setJobId()
  // ============================

  describe('setJobId()', () => {
    test('delegates to verificationRepository.setJobId', async () => {
      const { service, verificationRepository } = createService();

      await service.setJobId(42, 'job-uuid');

      expect(verificationRepository.setJobId).toHaveBeenCalledWith(42, 'job-uuid');
    });
  });

  // ============================
  // deleteRun()
  // ============================

  describe('deleteRun()', () => {
    test('delegates to verificationRepository.deleteById', async () => {
      const { service, verificationRepository } = createService();

      await service.deleteRun(42);

      expect(verificationRepository.deleteById).toHaveBeenCalledWith(42);
    });
  });

  // ============================
  // findLatestNonFailed()
  // ============================

  describe('findLatestNonFailed()', () => {
    test('delegates to verificationRepository.findLatestNonFailed', async () => {
      const { service, verificationRepository } = createService();
      const entity = mockVerificationEntity();
      verificationRepository.findLatestNonFailed.mockResolvedValue(entity);

      const result = await service.findLatestNonFailed('addr123');

      expect(result).toBe(entity);
      expect(verificationRepository.findLatestNonFailed).toHaveBeenCalledWith('addr123');
    });
  });

  // ============================
  // markFailed()
  // ============================

  describe('markFailed()', () => {
    test('delegates to verificationRepository.markFailed', async () => {
      const { service, verificationRepository } = createService();

      await service.markFailed(42);

      expect(verificationRepository.markFailed).toHaveBeenCalledWith(42);
    });
  });

  // ============================
  // saveResults()
  // ============================

  describe('saveResults()', () => {
    test('saves metadata via repository and verdicts via claimService', async () => {
      const { service, verificationRepository, claimService } = createService();
      const result = mockVerificationResult();

      await service.saveResults(42, 'addr123', result);

      expect(verificationRepository.saveVerificationMetadata).toHaveBeenCalledWith(42, result.metadata);
      expect(claimService.saveVerdicts).toHaveBeenCalledWith(42, 'addr123', result.verdicts);
    });
  });

  // ============================
  // verify()
  // ============================

  describe('verify()', () => {
    test('delegates to browser-agent verifyClaims orchestrator', async () => {
      const { service, learningService } = createService();
      const claims = [{ claim: 'Test claim', passCondition: 'Pass if it works', platform: ClaimPlatform.Web }];

      const result = await service.verify('https://example.com', claims, 'addr123');

      expect(result.verdicts).toHaveLength(1);
      expect(result.verdicts[0].status).toBe('verified');

      // Verify the orchestrator was called with the correct arguments
      const { verifyClaims } = require('../../src/services/browser-agent/orchestrator');
      expect(verifyClaims).toHaveBeenCalledWith(
        claims,
        'https://example.com',
        learningService,
        null, // langfuse client (disabled in tests)
        'addr123',
        undefined,
        undefined,
      );
    });

    test('logs "unknown" when tokenAddress is undefined', async () => {
      const { service } = createService();
      const claims = [{ claim: 'Test', passCondition: 'Pass', platform: ClaimPlatform.Web }];

      // Spy on the real Logger instance to verify the log message
      const logSpy = jest.spyOn((service as any).logger, 'log').mockImplementation(() => {});

      await service.verify('https://example.com', claims);

      // tokenAddress is undefined → logs 'unknown' instead of the address
      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('unknown'));
    });
  });
});
