import { ClaimEntity } from '../../src/claim/claim.entity';
import { ClaimVerdictEntity } from '../../src/claim/claim-verdict.entity';
import { ClaimVerdictRepository } from '../../src/claim/claim-verdict.repository';

// ====================================================================
// ClaimVerdictRepository — verdict persistence.
//
// Tests findAllForToken() which queries all historical verdicts for a
// token. We mock the TypeORM Repository to capture find() arguments.
// ====================================================================

// Creates a ClaimVerdictRepository with a mocked TypeORM Repository.
// The @InjectRepository decorator is just NestJS metadata — passing
// a mock directly to the constructor works the same as DI at runtime.
const createMockRepository = () => {
  const mockRepo = {
    find: jest.fn().mockResolvedValue([]),
    save: jest.fn().mockImplementation((entities: ClaimVerdictEntity[]) => Promise.resolve(entities)),
  };

  const repo = new ClaimVerdictRepository(mockRepo as any);

  return { repo, mockRepo };
};

// ====================================================================
// findAllForToken
// ====================================================================

describe('ClaimVerdictRepository.findAllForToken()', () => {
  test('queries verdicts filtered by token address, ordered by id DESC', async () => {
    const { repo, mockRepo } = createMockRepository();

    await repo.findAllForToken('So1anaAddr3ss');

    expect(mockRepo.find).toHaveBeenCalledWith({
      where: { claim: { token: { address: 'So1anaAddr3ss' } } },
      relations: { claim: true },
      order: { id: 'DESC' },
    });
  });

  test('returns empty array when no verdicts exist', async () => {
    const { repo } = createMockRepository();

    const result = await repo.findAllForToken('unknown-addr');

    expect(result).toEqual([]);
  });
});

// ====================================================================
// saveVerdicts
// ====================================================================

describe('ClaimVerdictRepository.saveVerdicts()', () => {
  test('creates verdict entities for matching claims', async () => {
    const { repo, mockRepo } = createMockRepository();
    const claim = Object.assign(new ClaimEntity(0, 'Token swap', 'Condition'), { id: 1 });

    const verdicts = [
      {
        claim: 'Token swap',
        status: 'verified' as const,
        evidence: 'Works',
        reasonCode: 'REAL_OUTPUT_OBSERVED' as const,
        confidence: 0.85,
      },
    ];

    await repo.saveVerdicts(42, [claim], verdicts);

    expect(mockRepo.save).toHaveBeenCalledTimes(1);
    const saved: ClaimVerdictEntity[] = mockRepo.save.mock.calls[0][0];
    expect(saved).toHaveLength(1);
    expect(saved[0]).toBeInstanceOf(ClaimVerdictEntity);
    expect(saved[0].status).toBe('verified');
    expect(saved[0].evidence).toBe('Works');
  });

  test('warns and skips verdicts for unknown claim text', async () => {
    const { repo, mockRepo } = createMockRepository();
    // Spy on the real Logger instance created by the constructor
    const warnSpy = jest.spyOn((repo as any).logger, 'warn').mockImplementation(() => {});
    const claim = Object.assign(new ClaimEntity(0, 'Token swap', 'Condition'), { id: 1 });

    const verdicts = [
      {
        claim: 'Unknown claim',
        status: 'larp' as const,
        evidence: 'Missing',
        reasonCode: 'NEGATIVE_PROOF' as const,
        confidence: 0.7,
      },
    ];

    await repo.saveVerdicts(42, [claim], verdicts);

    // Should have logged a warning about the unmatched claim
    expect(warnSpy).toHaveBeenCalled();
    // No matching entities → returns [] without calling save
    expect(mockRepo.save).not.toHaveBeenCalled();
  });

  test('returns empty array when verdict list is empty', async () => {
    const { repo, mockRepo } = createMockRepository();
    const claim = Object.assign(new ClaimEntity(0, 'Token swap', 'Condition'), { id: 1 });

    const result = await repo.saveVerdicts(42, [claim], []);

    expect(result).toEqual([]);
    expect(mockRepo.save).not.toHaveBeenCalled();
  });
});
