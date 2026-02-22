import { ClaimEntity } from '../../src/infrastructure/persistence/entities/claim.entity';
import { ClaimRepository } from '../../src/infrastructure/persistence/repositories/claim.repository';

// ====================================================================
// ClaimRepository.updateClaimVerdicts() — verdict-to-claim matching.
//
// The method loads all claims for a verification, builds a Map from
// claim text → entity, then matches each verdict to its DB row.
// We mock the TypeORM Repository to return fake claim entities from
// `find()` and capture what gets passed to `save()`.
// ====================================================================

// Helper — creates a ClaimEntity with optional verdict fields
const makeClaimEntity = (
  id: number,
  claim: string,
  passCondition: string,
  position: number = 0,
): ClaimEntity => {
  const entity = new ClaimEntity(position, claim, passCondition);
  // Simulate a DB-hydrated entity with an id
  Object.assign(entity, { id });
  return entity;
};

// Creates a mock TypeORM Repository with jest.fn() stubs for find() and save()
const createMockRepository = (claims: ClaimEntity[]) => {
  const mockRepo = {
    find: jest.fn().mockResolvedValue(claims),
    save: jest.fn().mockImplementation((entities: ClaimEntity[]) => Promise.resolve(entities)),
  };

  // ClaimRepository's constructor expects @InjectRepository(ClaimEntity),
  // but we bypass DI and set the private field directly
  const repo = Object.create(ClaimRepository.prototype) as ClaimRepository;
  Object.assign(repo, { repository: mockRepo });

  return { repo, mockRepo };
};

describe('ClaimRepository.updateClaimVerdicts()', () => {
  test('matches verdicts to claims by claim text and updates fields', async () => {
    const claims = [
      makeClaimEntity(1, 'Token swap', 'Pass if swap returns a quote', 0),
      makeClaimEntity(2, 'Staking rewards', 'Pass if staking APY is displayed', 1),
    ];
    const { repo, mockRepo } = createMockRepository(claims);

    await repo.updateClaimVerdicts(42, [
      {
        claim: 'Token swap',
        status: 'verified',
        evidence: 'Swap returned a quote',
        reasonCode: 'REAL_OUTPUT_OBSERVED',
        confidence: 0.95,
      },
      {
        claim: 'Staking rewards',
        status: 'larp',
        evidence: 'No staking page found',
        reasonCode: 'NEGATIVE_PROOF',
        confidence: 0.8,
      },
    ]);

    // save() should be called once with both updated entities
    expect(mockRepo.save).toHaveBeenCalledTimes(1);
    const saved: ClaimEntity[] = mockRepo.save.mock.calls[0][0];
    expect(saved).toHaveLength(2);

    // First claim should have the verdict applied
    expect(saved[0].status).toBe('verified');
    expect(saved[0].evidence).toBe('Swap returned a quote');
    expect(saved[0].reasonCode).toBe('REAL_OUTPUT_OBSERVED');
    expect(saved[0].confidence).toBe(0.95);

    // Second claim should have the verdict applied
    expect(saved[1].status).toBe('larp');
    expect(saved[1].evidence).toBe('No staking page found');
    expect(saved[1].reasonCode).toBe('NEGATIVE_PROOF');
    expect(saved[1].confidence).toBe(0.8);
  });

  test('skips verdicts that do not match any claim text', async () => {
    const claims = [makeClaimEntity(1, 'Token swap', 'Pass if swap returns a quote', 0)];
    const { repo, mockRepo } = createMockRepository(claims);

    await repo.updateClaimVerdicts(42, [
      { claim: 'Token swap', status: 'verified', evidence: 'Works' },
      // This verdict has no matching claim in the DB — should be silently skipped
      { claim: 'Non-existent claim', status: 'larp', evidence: 'Missing' },
    ]);

    const saved: ClaimEntity[] = mockRepo.save.mock.calls[0][0];
    expect(saved).toHaveLength(1);
    expect(saved[0].claim).toBe('Token swap');
  });

  test('does not call save when no verdicts match', async () => {
    const claims = [makeClaimEntity(1, 'Token swap', 'Pass if swap returns a quote', 0)];
    const { repo, mockRepo } = createMockRepository(claims);

    await repo.updateClaimVerdicts(42, [
      { claim: 'Completely different claim', status: 'verified', evidence: 'N/A' },
    ]);

    // save() should not be called since no verdicts matched
    expect(mockRepo.save).not.toHaveBeenCalled();
  });

  test('maps undefined verdict fields to null on the entity', async () => {
    const claims = [makeClaimEntity(1, 'Token swap', 'Pass if swap returns a quote', 0)];
    const { repo, mockRepo } = createMockRepository(claims);

    // Verdict with only required fields — reasonCode and confidence are undefined
    await repo.updateClaimVerdicts(42, [
      { claim: 'Token swap', status: 'untestable' },
    ]);

    const saved: ClaimEntity[] = mockRepo.save.mock.calls[0][0];
    expect(saved[0].status).toBe('untestable');
    expect(saved[0].evidence).toBeNull();
    expect(saved[0].reasonCode).toBeNull();
    expect(saved[0].confidence).toBeNull();
  });

  test('handles empty verdicts array without calling save', async () => {
    const claims = [makeClaimEntity(1, 'Token swap', 'Pass if swap returns a quote', 0)];
    const { repo, mockRepo } = createMockRepository(claims);

    await repo.updateClaimVerdicts(42, []);

    expect(mockRepo.save).not.toHaveBeenCalled();
  });
});
