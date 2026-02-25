import { ClaimEntity } from '../../src/infrastructure/persistence/entities/claim.entity';
import { ClaimRepository } from '../../src/infrastructure/persistence/repositories/claim.repository';

// ====================================================================
// ClaimRepository — claim persistence on token.
//
// Tests findByTokenAddress() and saveClaimsForToken(), which read/write
// claim rows for a token. We mock the TypeORM Repository to capture
// what gets passed to find() and save().
// ====================================================================

// Creates a mock TypeORM Repository and injects it into a ClaimRepository
const createMockRepository = () => {
  const mockRepo = {
    find: jest.fn().mockResolvedValue([]),
    save: jest.fn().mockImplementation((entities: ClaimEntity[]) => Promise.resolve(entities)),
  };

  // Bypass DI — set the private `repository` field directly
  const repo = Object.create(ClaimRepository.prototype) as ClaimRepository;
  Object.assign(repo, { repository: mockRepo });

  return { repo, mockRepo };
};

// ====================================================================
// findByTokenAddress
// ====================================================================

describe('ClaimRepository.findByTokenAddress()', () => {
  test('queries claims filtered by token address, ordered by position', async () => {
    const { repo, mockRepo } = createMockRepository();

    await repo.findByTokenAddress('So1anaAddr3ss');

    expect(mockRepo.find).toHaveBeenCalledWith({
      where: { token: { address: 'So1anaAddr3ss' } },
      order: { position: 'ASC' },
    });
  });

  test('returns empty array when no claims exist', async () => {
    const { repo } = createMockRepository();

    const result = await repo.findByTokenAddress('unknown-addr');

    expect(result).toEqual([]);
  });

  test('returns claim entities from the repository', async () => {
    const claim1 = new ClaimEntity(0, 'Token swap', 'Pass if swap returns a quote');
    const claim2 = new ClaimEntity(1, 'Staking rewards', 'Pass if staking APY is displayed');
    const { repo, mockRepo } = createMockRepository();
    mockRepo.find.mockResolvedValue([claim1, claim2]);

    const result = await repo.findByTokenAddress('So1anaAddr3ss');

    expect(result).toHaveLength(2);
    expect(result[0].claim).toBe('Token swap');
    expect(result[1].claim).toBe('Staking rewards');
  });
});

// ====================================================================
// saveClaimsForToken
// ====================================================================

describe('ClaimRepository.saveClaimsForToken()', () => {
  test('builds ClaimEntity rows with correct position, claim, and passCondition', async () => {
    const { repo, mockRepo } = createMockRepository();

    await repo.saveClaimsForToken('So1anaAddr3ss', [
      { claim: 'Token swap', passCondition: 'Pass if swap returns a quote' },
      { claim: 'Staking rewards', passCondition: 'Pass if staking APY is displayed' },
    ]);

    expect(mockRepo.save).toHaveBeenCalledTimes(1);
    const saved: ClaimEntity[] = mockRepo.save.mock.calls[0][0];
    expect(saved).toHaveLength(2);

    // First claim — position 0
    expect(saved[0].position).toBe(0);
    expect(saved[0].claim).toBe('Token swap');
    expect(saved[0].passCondition).toBe('Pass if swap returns a quote');

    // Second claim — position 1
    expect(saved[1].position).toBe(1);
    expect(saved[1].claim).toBe('Staking rewards');
    expect(saved[1].passCondition).toBe('Pass if staking APY is displayed');
  });

  test('sets the token relation FK on each entity', async () => {
    const { repo, mockRepo } = createMockRepository();

    await repo.saveClaimsForToken('So1anaAddr3ss', [
      { claim: 'Token swap', passCondition: 'Pass if swap returns a quote' },
    ]);

    const saved: ClaimEntity[] = mockRepo.save.mock.calls[0][0];
    // The token relation is set as a partial object so TypeORM links the FK
    expect(saved[0].token).toEqual({ address: 'So1anaAddr3ss' });
  });

  test('handles empty claims array', async () => {
    const { repo, mockRepo } = createMockRepository();

    const result = await repo.saveClaimsForToken('So1anaAddr3ss', []);

    expect(mockRepo.save).toHaveBeenCalledWith([]);
    expect(result).toEqual([]);
  });
});
