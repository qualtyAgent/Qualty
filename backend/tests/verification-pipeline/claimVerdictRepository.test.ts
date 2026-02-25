import { ClaimEntity } from '../../src/infrastructure/persistence/entities/claim.entity';
import { ClaimVerdictEntity } from '../../src/infrastructure/persistence/entities/claim-verdict.entity';
import { ClaimVerdictRepository } from '../../src/infrastructure/persistence/repositories/claim-verdict.repository';

// ====================================================================
// ClaimVerdictRepository.saveVerdicts() — verdict-to-claim matching.
//
// The method takes a list of ClaimEntity rows and ClaimVerdict objects,
// matches each verdict to its claim by text, and creates ClaimVerdictEntity
// rows linking the verdict to both the verification and the claim.
// We mock the TypeORM Repository to capture what gets passed to `save()`.
// ====================================================================

// Helper — creates a ClaimEntity with a given id and claim text
const makeClaimEntity = (id: number, claim: string, passCondition: string, position: number = 0): ClaimEntity => {
  const entity = new ClaimEntity(position, claim, passCondition);
  Object.assign(entity, { id });
  return entity;
};

// Creates a mock TypeORM Repository with jest.fn() stubs for save()
const createMockRepository = () => {
  const mockRepo = {
    save: jest.fn().mockImplementation((entities: ClaimVerdictEntity[]) => Promise.resolve(entities)),
    find: jest.fn().mockResolvedValue([]),
  };

  // Bypass DI — set the private `repository` and `logger` fields directly
  const repo = Object.create(ClaimVerdictRepository.prototype) as ClaimVerdictRepository;
  const mockLogger = { warn: jest.fn(), log: jest.fn(), error: jest.fn() };
  Object.assign(repo, { repository: mockRepo, logger: mockLogger });

  return { repo, mockRepo };
};

describe('ClaimVerdictRepository.saveVerdicts()', () => {
  test('matches verdicts to claims by claim text and creates verdict entities', async () => {
    const claims = [
      makeClaimEntity(1, 'Token swap', 'Pass if swap returns a quote', 0),
      makeClaimEntity(2, 'Staking rewards', 'Pass if staking APY is displayed', 1),
    ];
    const { repo, mockRepo } = createMockRepository();

    await repo.saveVerdicts(42, claims, [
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

    // save() should be called once with both verdict entities
    expect(mockRepo.save).toHaveBeenCalledTimes(1);
    const saved: ClaimVerdictEntity[] = mockRepo.save.mock.calls[0][0];
    expect(saved).toHaveLength(2);

    // First verdict should match the "Token swap" claim
    expect(saved[0].status).toBe('verified');
    expect(saved[0].evidence).toBe('Swap returned a quote');
    expect(saved[0].reasonCode).toBe('REAL_OUTPUT_OBSERVED');
    expect(saved[0].confidence).toBe(0.95);
    expect(saved[0].claim).toBe(claims[0]);

    // Second verdict should match the "Staking rewards" claim
    expect(saved[1].status).toBe('larp');
    expect(saved[1].evidence).toBe('No staking page found');
    expect(saved[1].reasonCode).toBe('NEGATIVE_PROOF');
    expect(saved[1].confidence).toBe(0.8);
    expect(saved[1].claim).toBe(claims[1]);
  });

  test('skips verdicts that do not match any claim text', async () => {
    const claims = [makeClaimEntity(1, 'Token swap', 'Pass if swap returns a quote', 0)];
    const { repo, mockRepo } = createMockRepository();

    await repo.saveVerdicts(42, claims, [
      { claim: 'Token swap', status: 'verified', evidence: 'Works' },
      // This verdict has no matching claim — should be silently skipped
      { claim: 'Non-existent claim', status: 'larp', evidence: 'Missing' },
    ]);

    const saved: ClaimVerdictEntity[] = mockRepo.save.mock.calls[0][0];
    expect(saved).toHaveLength(1);
    expect(saved[0].claim).toBe(claims[0]);
  });

  test('does not call save when no verdicts match', async () => {
    const claims = [makeClaimEntity(1, 'Token swap', 'Pass if swap returns a quote', 0)];
    const { repo, mockRepo } = createMockRepository();

    await repo.saveVerdicts(42, claims, [{ claim: 'Completely different claim', status: 'verified', evidence: 'N/A' }]);

    // save() should not be called since no verdicts matched any claim
    expect(mockRepo.save).not.toHaveBeenCalled();
  });

  test('handles empty verdicts array without calling save', async () => {
    const claims = [makeClaimEntity(1, 'Token swap', 'Pass if swap returns a quote', 0)];
    const { repo, mockRepo } = createMockRepository();

    await repo.saveVerdicts(42, claims, []);

    expect(mockRepo.save).not.toHaveBeenCalled();
  });

  test('maps undefined verdict fields to null on the entity', async () => {
    const claims = [makeClaimEntity(1, 'Token swap', 'Pass if swap returns a quote', 0)];
    const { repo, mockRepo } = createMockRepository();

    // Verdict with only required fields — evidence, reasonCode, confidence are undefined
    await repo.saveVerdicts(42, claims, [{ claim: 'Token swap', status: 'untestable' }]);

    const saved: ClaimVerdictEntity[] = mockRepo.save.mock.calls[0][0];
    expect(saved[0].status).toBe('untestable');
    expect(saved[0].evidence).toBeNull();
    expect(saved[0].reasonCode).toBeNull();
    expect(saved[0].confidence).toBeNull();
  });
});
