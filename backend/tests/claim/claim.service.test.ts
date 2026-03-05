import { ClaimEntity } from '../../src/claim/claim.entity';
import { ClaimService } from '../../src/claim/claim.service';
import { ClaimPlatform } from '../../src/types/claim';
import {
  createMockClaimRepository,
  createMockClaimVerdictRepository,
  createMockTwitterAgentService,
} from '../mocks/factories';

describe('ClaimService', () => {
  const createService = () => {
    const twitterAgentService = createMockTwitterAgentService();
    const claimRepository = createMockClaimRepository();
    const claimVerdictRepository = createMockClaimVerdictRepository();

    const service = new ClaimService(twitterAgentService, claimRepository, claimVerdictRepository);

    return { service, twitterAgentService, claimRepository, claimVerdictRepository };
  };

  // ============================
  // extractClaims()
  // ============================

  describe('extractClaims()', () => {
    test('delegates to twitterAgentService.analyze', async () => {
      const { service, twitterAgentService } = createService();
      const fakeResult = { profile: { handle: 'test' }, claims: [], tweetsUsed: [], cost: undefined };
      twitterAgentService.analyze.mockResolvedValue(fakeResult);

      const result = await service.extractClaims('https://x.com/test');

      expect(twitterAgentService.analyze).toHaveBeenCalledWith('https://x.com/test');
      expect(result).toBe(fakeResult);
    });

    test('returns null when agent returns null', async () => {
      const { service, twitterAgentService } = createService();
      twitterAgentService.analyze.mockResolvedValue(null);

      const result = await service.extractClaims('https://x.com/test');

      expect(result).toBeNull();
    });
  });

  // ============================
  // findByToken()
  // ============================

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
        { claim: 'Token swap', passCondition: 'Pass if swap works', platform: ClaimPlatform.Web },
        { claim: 'Staking', passCondition: 'Pass if staking APY', platform: ClaimPlatform.Web },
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
      const claims = [{ claim: 'Token swap', passCondition: 'Pass if swap works', platform: ClaimPlatform.Web }];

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
