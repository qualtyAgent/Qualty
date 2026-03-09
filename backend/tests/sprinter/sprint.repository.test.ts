import { SprintRepository, CreateSprintInput } from '../../src/sprinter/sprint.repository';

// Creates a SprintRepository with a mocked TypeORM Repository.
// The @InjectRepository decorator is just NestJS metadata — passing
// a mock directly to the constructor works the same as DI at runtime.
const createMockRepository = () => {
  const mockRepo = {
    save: jest.fn().mockImplementation((entity: any) => Promise.resolve(entity)),
    create: jest.fn().mockImplementation((data: any) => data),
    findOne: jest.fn(),
  };

  const repo = new SprintRepository(mockRepo as any);

  return { repo, mockRepo };
};

// ====================================================================
// findLatestByAddress()
// ====================================================================

describe('SprintRepository.findLatestByAddress()', () => {
  test('returns entity when found', async () => {
    const { repo, mockRepo } = createMockRepository();
    const fakeEntity = { id: 'uuid-123', checks: [] };
    mockRepo.findOne.mockResolvedValue(fakeEntity);

    const result = await repo.findLatestByAddress('SoLAddr');

    expect(result).toBe(fakeEntity);
    // Verifies query shape: filter by token address, order newest first,
    // eagerly load the token relation for toSprintResult()
    expect(mockRepo.findOne).toHaveBeenCalledWith({
      where: { token: { address: 'SoLAddr' } },
      order: { createdAt: 'DESC' },
      relations: { token: true },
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
// save()
// ====================================================================

describe('SprintRepository.save()', () => {
  test('calls create + save with mapped fields', async () => {
    const { repo, mockRepo } = createMockRepository();
    const input: CreateSprintInput = {
      address: 'SoLAddr',
      checks: [{ type: 'ca', status: 'match', summary: 'CA found' }],
      pagesVisited: ['https://example.com'],
      siteUnreachable: false,
      durationMs: 4321,
      domainCheckResult: { passed: true, domainType: 'custom' },
      error: 'Something went wrong',
    };

    await repo.save(input);

    // create() should map input fields to entity shape, linking token via
    // a partial TokenEntity reference (TypeORM resolves the FK from address)
    expect(mockRepo.create).toHaveBeenCalledWith({
      token: { address: 'SoLAddr' },
      checks: input.checks,
      pagesVisited: input.pagesVisited,
      siteUnreachable: false,
      durationMs: 4321,
      domainCheckResult: input.domainCheckResult,
      error: 'Something went wrong',
    });
    expect(mockRepo.save).toHaveBeenCalled();
  });

  test('maps undefined error to null', async () => {
    const { repo, mockRepo } = createMockRepository();
    const input: CreateSprintInput = {
      address: 'SoLAddr',
      checks: [],
      pagesVisited: [],
      siteUnreachable: true,
      durationMs: 0,
      domainCheckResult: null,
    };

    await repo.save(input);

    // When error is omitted, the ?? null coalescing maps it to null
    const createArg = mockRepo.create.mock.calls[0][0];
    expect(createArg.error).toBeNull();
  });

  test('maps null domainCheckResult through unchanged', async () => {
    const { repo, mockRepo } = createMockRepository();
    const input: CreateSprintInput = {
      address: 'SoLAddr',
      checks: [],
      pagesVisited: [],
      siteUnreachable: false,
      durationMs: 100,
      domainCheckResult: null,
    };

    await repo.save(input);

    const createArg = mockRepo.create.mock.calls[0][0];
    expect(createArg.domainCheckResult).toBeNull();
  });
});
