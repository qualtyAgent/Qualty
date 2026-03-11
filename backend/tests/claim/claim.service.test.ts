import { ClaimEntity } from '../../src/claim/claim.entity';
import { ClaimService } from '../../src/claim/claim.service';
import { ClaimLane, ClaimPlatform } from '../../src/types/claim';
import { createMockClaimRepository, createMockClaimVerdictRepository } from '../mocks/factories';

describe('ClaimService', () => {
  const createService = () => {
    const claimRepository = createMockClaimRepository();
    const claimVerdictRepository = createMockClaimVerdictRepository();

    const service = new ClaimService(claimRepository, claimVerdictRepository);

    return { service, claimRepository, claimVerdictRepository };
  };

  describe('findByToken()', () => {
    test('returns mapped ExtractedClaim[] from ClaimEntity[]', async () => {
      const { service, claimRepository } = createService();

      const entities = [
        Object.assign(new ClaimEntity(0, 'Token swap', 'Pass if swap works', ClaimPlatform.Web), { id: 1 }),
        Object.assign(new ClaimEntity(1, 'Staking', 'Pass if staking APY', ClaimPlatform.Web), { id: 2 }),
      ];
      claimRepository.findByTokenAddress.mockResolvedValue(entities);

      const result = await service.findByToken('addr123');

      expect(result).toEqual([
        {
          claim: 'Token swap',
          passCondition: 'Pass if swap works',
          platform: ClaimPlatform.Web,
          lanes: ['ui'] as ClaimLane[],
        },
        {
          claim: 'Staking',
          passCondition: 'Pass if staking APY',
          platform: ClaimPlatform.Web,
          lanes: ['ui'] as ClaimLane[],
        },
      ]);
    });

    test('returns empty array when no claims exist', async () => {
      const { service } = createService();

      const result = await service.findByToken('addr123');

      expect(result).toEqual([]);
    });
  });

  // ============================
  // saveForToken()
  // ============================

  describe('saveForToken()', () => {
    test('delegates to claimRepository.saveClaimsForToken', async () => {
      const { service, claimRepository } = createService();
      const claims = [
        {
          claim: 'Token swap',
          passCondition: 'Pass if swap works',
          platform: ClaimPlatform.Web,
          lanes: ['ui'] as ClaimLane[],
        },
      ];

      await service.saveForToken('addr123', claims);

      expect(claimRepository.saveClaimsForToken).toHaveBeenCalledWith('addr123', claims);
    });
  });

  // ============================
  // saveVerdicts()
  // ============================

  describe('saveVerdicts()', () => {
    test('loads claims from claimRepository, then saves via claimVerdictRepository', async () => {
      const { service, claimRepository, claimVerdictRepository } = createService();

      const claimEntities = [Object.assign(new ClaimEntity(0, 'Token swap', 'Condition'), { id: 1 })];
      claimRepository.findByTokenAddress.mockResolvedValue(claimEntities);

      const verdicts = [{ claim: 'Token swap', status: 'verified' as const, evidence: 'Works' }];

      await service.saveVerdicts(42, 'addr123', verdicts);

      expect(claimRepository.findByTokenAddress).toHaveBeenCalledWith('addr123');
      expect(claimVerdictRepository.saveVerdicts).toHaveBeenCalledWith(42, claimEntities, verdicts);
    });
  });
});
