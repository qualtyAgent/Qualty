import { VerificationRepository } from '../../src/infrastructure/persistence/repositories/verification.repository';

// Creates a VerificationRepository with a mocked TypeORM Repository.
// The @InjectRepository decorator is just NestJS metadata — passing
// a mock directly to the constructor works the same as DI at runtime.
const createMockRepository = () => {
  const mockRepo = {
    save: jest.fn().mockImplementation((entity: any) => Promise.resolve(entity)),
    create: jest.fn().mockImplementation((data: any) => data),
    findOne: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  };

  const repo = new VerificationRepository(mockRepo as any);

  return { repo, mockRepo };
};

// ====================================================================
// findLatestByAddress()
// ====================================================================

describe('VerificationRepository.findLatestByAddress()', () => {
  test('queries with token address, DESC order, and nested relations', async () => {
    const { repo, mockRepo } = createMockRepository();
    const fakeEntity = { id: 1 };
    mockRepo.findOne.mockResolvedValue(fakeEntity);

    const result = await repo.findLatestByAddress('addr123');

    expect(result).toBe(fakeEntity);
    expect(mockRepo.findOne).toHaveBeenCalledWith({
      where: { token: { address: 'addr123' } },
      order: { createdAt: 'DESC' },
      relations: { claimVerdicts: { claim: true } },
    });
  });

  test('returns null when not found', async () => {
    const { repo, mockRepo } = createMockRepository();
    mockRepo.findOne.mockResolvedValue(null);

    const result = await repo.findLatestByAddress('missing');

    expect(result).toBeNull();
  });
});

// ====================================================================
// findLatestNonFailed()
// ====================================================================

describe('VerificationRepository.findLatestNonFailed()', () => {
  test('queries with failedAt IS NULL filter', async () => {
    const { repo, mockRepo } = createMockRepository();
    const fakeEntity = { id: 2 };
    mockRepo.findOne.mockResolvedValue(fakeEntity);

    const result = await repo.findLatestNonFailed('addr123');

    expect(result).toBe(fakeEntity);
    // Verify the where clause includes the IsNull() filter for failedAt
    const callArgs = mockRepo.findOne.mock.calls[0][0];
    expect(callArgs.where.token).toEqual({ address: 'addr123' });
    expect(callArgs.where.failedAt).toBeDefined();
    expect(callArgs.order).toEqual({ createdAt: 'DESC' });
    expect(callArgs.relations).toEqual({ claimVerdicts: { claim: true } });
  });
});

// ====================================================================
// createForToken()
// ====================================================================

describe('VerificationRepository.createForToken()', () => {
  test('calls create + save with correct fields', async () => {
    const { repo, mockRepo } = createMockRepository();

    await repo.createForToken({
      address: 'addr123',
      tweetsUsed: ['tweet1', 'tweet2'],
      cost: { socialData: 0.01, llm: 0.02, total: 0.03 },
    });

    expect(mockRepo.create).toHaveBeenCalledWith({
      token: { address: 'addr123' },
      tweetsUsed: ['tweet1', 'tweet2'],
      cost: { socialData: 0.01, llm: 0.02, total: 0.03 },
    });
    expect(mockRepo.save).toHaveBeenCalled();
  });

  test('maps null tweetsUsed and cost', async () => {
    const { repo, mockRepo } = createMockRepository();

    await repo.createForToken({ address: 'addr123' });

    const createArg = mockRepo.create.mock.calls[0][0];
    expect(createArg.tweetsUsed).toBeNull();
    expect(createArg.cost).toBeNull();
  });
});

// ====================================================================
// setJobId()
// ====================================================================

describe('VerificationRepository.setJobId()', () => {
  test('calls update with verificationId and jobId', async () => {
    const { repo, mockRepo } = createMockRepository();

    await repo.setJobId(42, 'job-uuid-abc');

    expect(mockRepo.update).toHaveBeenCalledWith(42, { jobId: 'job-uuid-abc' });
  });
});

// ====================================================================
// deleteById()
// ====================================================================

describe('VerificationRepository.deleteById()', () => {
  test('calls delete with correct id', async () => {
    const { repo, mockRepo } = createMockRepository();

    await repo.deleteById(99);

    expect(mockRepo.delete).toHaveBeenCalledWith(99);
  });
});

// ====================================================================
// markFailed()
// ====================================================================

describe('VerificationRepository.markFailed()', () => {
  test('calls update with verificationId and a failedAt timestamp', async () => {
    const { repo, mockRepo } = createMockRepository();

    await repo.markFailed(42);

    expect(mockRepo.update).toHaveBeenCalledWith(42, { failedAt: expect.any(Date) });
  });
});

// ====================================================================
// saveVerificationMetadata()
// ====================================================================

describe('VerificationRepository.saveVerificationMetadata()', () => {
  test('calls update with verificationId and metadata', async () => {
    const { repo, mockRepo } = createMockRepository();
    const metadata = { stepsUsed: 10, totalTimeMs: 5000, runId: 'run-abc', apiCost: 0.05, llmCalls: 8 };

    await repo.saveVerificationMetadata(42, metadata);

    expect(mockRepo.update).toHaveBeenCalledWith(42, { verificationMetadata: metadata });
  });
});
