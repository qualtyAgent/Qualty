import { ClaimService } from '../../src/claim/claim.service';
import type { ClaimRow } from '../../src/claim/claim.converters';
import { ClaimLane, ClaimPlatform } from '../../src/types/claim';
import { STICKY_VERIFIED_TOKEN_ADDRESS } from '../../src/types/verification';
import { createMockClaimRepository, createMockClaimVerdictRepository } from '../mocks/factories';

/** Helper — builds a minimal ClaimRow for testing. */
const makeClaimRow = (id: number, claim: string, passCondition: string, position = 0): ClaimRow =>
  ({
    id,
    claim,
    passCondition,
    position,
    platform: 'web',
    lanes: ['ui'],
    tokenAddress: 'addr',
    createdAt: new Date(),
    updatedAt: new Date(),
  }) as ClaimRow;

describe('ClaimService', () => {
  const createService = () => {
    const claimRepository = createMockClaimRepository();
    const claimVerdictRepository = createMockClaimVerdictRepository();

    const service = new ClaimService(claimRepository, claimVerdictRepository);

    return { service, claimRepository, claimVerdictRepository };
  };

  describe('findByToken()', () => {
    test('returns mapped ExtractedClaim[] from ClaimRow[]', async () => {
      const { service, claimRepository } = createService();

      const rows = [
        makeClaimRow(1, 'Token swap', 'Pass if swap works', 0),
        makeClaimRow(2, 'Staking', 'Pass if staking APY', 1),
      ];
      claimRepository.findByTokenAddress.mockResolvedValue(rows);

      const result = await service.findByToken('addr123');

      expect(result).toEqual([
        {
          claim: 'Token swap',
          passCondition: 'Pass if swap works',
          platform: 'web',
          lanes: ['ui'] as ClaimLane[],
        },
        {
          claim: 'Staking',
          passCondition: 'Pass if staking APY',
          platform: 'web',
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
  // enrichWithBestVerdicts()
  // ============================

  describe('enrichWithBestVerdicts()', () => {
    test('returns verdicts unchanged for non-sticky token', async () => {
      const { service } = createService();
      const verdicts = [
        {
          claim: 'Swap',
          status: 'verified' as const,
          evidence: 'Works',
          reasonCode: 'REAL_OUTPUT_OBSERVED' as const,
          confidence: 0.85,
        },
      ];

      const result = await service.enrichWithBestVerdicts(verdicts, 'non-sticky-addr');

      expect(result).toBe(verdicts);
    });

    test('returns best verdicts for sticky token when available', async () => {
      const { service, claimVerdictRepository } = createService();
      const verdicts = [
        {
          claim: 'Swap',
          status: 'inconclusive' as const,
          evidence: 'Flaky',
          reasonCode: 'INSUFFICIENT_EVIDENCE' as const,
          confidence: 0.3,
        },
      ];

      // findAllForToken returns verdict rows with claim relation loaded
      const claimRow = makeClaimRow(1, 'Swap', 'Pass', 0);
      claimVerdictRepository.findAllForToken.mockResolvedValue([
        {
          id: 10,
          status: 'verified',
          evidence: 'Prior run',
          reasonCode: 'REAL_OUTPUT_OBSERVED',
          confidence: 0.85,
          claimId: 1,
          verificationId: 5,
          claim: claimRow,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ]);

      const result = await service.enrichWithBestVerdicts(verdicts, STICKY_VERIFIED_TOKEN_ADDRESS);

      expect(result).toEqual([
        {
          claim: 'Swap',
          status: 'verified',
          evidence: 'Prior run',
          reasonCode: 'REAL_OUTPUT_OBSERVED',
          confidence: 0.85,
        },
      ]);
    });

    test('falls back to input verdicts for sticky token when best verdicts empty', async () => {
      const { service } = createService();
      const verdicts = [
        {
          claim: 'Swap',
          status: 'larp' as const,
          evidence: 'Not found',
          reasonCode: 'NEGATIVE_PROOF' as const,
          confidence: 0.75,
        },
      ];

      // findAllForToken returns empty → findBestVerdicts returns empty → fallback
      const result = await service.enrichWithBestVerdicts(verdicts, STICKY_VERIFIED_TOKEN_ADDRESS);

      expect(result).toBe(verdicts);
    });
  });

  // ============================
  // saveVerdicts()
  // ============================

  describe('saveVerdicts()', () => {
    test('loads claims from claimRepository, then saves via claimVerdictRepository', async () => {
      const { service, claimRepository, claimVerdictRepository } = createService();

      const claimRows = [makeClaimRow(1, 'Token swap', 'Condition', 0)];
      claimRepository.findByTokenAddress.mockResolvedValue(claimRows);

      const verdicts = [
        {
          claim: 'Token swap',
          status: 'verified' as const,
          evidence: 'Works',
          reasonCode: 'REAL_OUTPUT_OBSERVED' as const,
          confidence: 0.85,
        },
      ];

      await service.saveVerdicts(42, 'addr123', verdicts);

      expect(claimRepository.findByTokenAddress).toHaveBeenCalledWith('addr123');
      expect(claimVerdictRepository.saveVerdicts).toHaveBeenCalledWith(42, claimRows, verdicts);
    });
  });
});
