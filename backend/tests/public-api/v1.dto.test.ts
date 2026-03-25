import {
  ClaimVerdictDto,
  FullScanResultDto,
  QuickScanResultDto,
  TokenScanResponseDto,
} from '../../src/public-api/v1/v1.dto';
import { FullScanData, QuickScanData, TokenScanData } from '../../src/public-api/public-api.types';
import { ClaimLane, ClaimPlatform } from '../../src/types/claim';
import { mockToken } from '../mocks/factories';

// ====================================================================
// V1 DTO tests — pure mapping from domain data to v1 API response.
// V1 quick scan uses string-based caStatus/socialsStatus fields.
// ====================================================================

describe('V1 DTOs', () => {
  // ── ClaimVerdictDto ─────────────────────────────────────────────

  describe('ClaimVerdictDto', () => {
    it('creates a pending claim verdict', () => {
      const dto = ClaimVerdictDto.fromPending('Token swap');

      expect(dto).toEqual({ claim: 'Token swap', status: 'pending', evidence: null });
    });

    it('creates a verdict from domain data', () => {
      const dto = ClaimVerdictDto.fromVerdict('Token swap', 'verified', 'Swap worked');

      expect(dto).toEqual({ claim: 'Token swap', status: 'verified', evidence: 'Swap worked' });
    });
  });

  // ── FullScanResultDto ───────────────────────────────────────────

  describe('FullScanResultDto', () => {
    it('maps not_verified to empty claims array', () => {
      const data: FullScanData = { status: 'not_verified' };

      const dto = FullScanResultDto.fromDomain(data);

      expect(dto).toEqual({ status: 'not_verified', claims: [] });
    });

    it('maps pending to claims with pending status', () => {
      const data: FullScanData = {
        status: 'pending',
        claims: [
          {
            claim: 'Token swap',
            passCondition: 'Pass if works',
            platform: ClaimPlatform.Web,
            lanes: ['ui'] as ClaimLane[],
          },
          { claim: 'Staking', passCondition: 'Pass if APY', platform: ClaimPlatform.Web, lanes: ['ui'] as ClaimLane[] },
        ],
      };

      const dto = FullScanResultDto.fromDomain(data);

      expect(dto.status).toBe('pending');
      expect(dto.claims).toEqual([
        { claim: 'Token swap', status: 'pending', evidence: null },
        { claim: 'Staking', status: 'pending', evidence: null },
      ]);
    });

    it('maps completed verdicts stripping internal fields', () => {
      const data: FullScanData = {
        status: 'completed',
        verdicts: [
          {
            claim: 'Token swap',
            status: 'verified',
            evidence: 'Swap worked',
            reasonCode: 'REAL_OUTPUT_OBSERVED',
            confidence: 0.85,
          },
          { claim: 'Staking', status: 'larp', evidence: 'Not found', reasonCode: 'NEGATIVE_PROOF', confidence: 0.75 },
        ],
      };

      const dto = FullScanResultDto.fromDomain(data);

      expect(dto.status).toBe('completed');
      expect(dto.claims).toEqual([
        { claim: 'Token swap', status: 'verified', evidence: 'Swap worked' },
        { claim: 'Staking', status: 'larp', evidence: 'Not found' },
      ]);
      // Verify internal fields are not present
      expect(dto.claims[0]).not.toHaveProperty('reasonCode');
      expect(dto.claims[0]).not.toHaveProperty('confidence');
    });
  });

  // ── QuickScanResultDto ──────────────────────────────────────────

  describe('QuickScanResultDto', () => {
    it('maps not_scanned to null fields', () => {
      const data: QuickScanData = { status: 'not_scanned' };

      const dto = QuickScanResultDto.fromDomain(data);

      expect(dto).toEqual({ status: 'not_scanned', caStatus: null, socialsStatus: null, siteUnreachable: null });
    });

    it('maps completed with raw SprintCheckStatus strings', () => {
      const data: QuickScanData = {
        status: 'completed',
        checks: [
          { type: 'ca', status: 'match', summary: 'CA found' },
          { type: 'social_twitter', status: 'mismatch', summary: 'Twitter mismatch' },
        ],
        siteUnreachable: false,
      };

      const dto = QuickScanResultDto.fromDomain(data);

      expect(dto).toEqual({
        status: 'completed',
        caStatus: 'match',
        socialsStatus: 'mismatch',
        siteUnreachable: false,
      });
    });

    it('returns null for missing check types', () => {
      const data: QuickScanData = {
        status: 'completed',
        checks: [{ type: 'ca', status: 'not_found', summary: 'CA not found' }],
        siteUnreachable: false,
      };

      const dto = QuickScanResultDto.fromDomain(data);

      expect(dto.caStatus).toBe('not_found');
      expect(dto.socialsStatus).toBeNull();
    });

    it('passes through siteUnreachable: true', () => {
      const data: QuickScanData = { status: 'completed', checks: [], siteUnreachable: true };

      const dto = QuickScanResultDto.fromDomain(data);

      expect(dto.siteUnreachable).toBe(true);
    });
  });

  // ── TokenScanResponseDto ─────────────────────────────────────────────────

  describe('TokenScanResponseDto', () => {
    it('maps full TokenScanData to v1 response', () => {
      const data: TokenScanData = {
        token: mockToken({ address: 'abc123', symbol: 'TEST', image: 'https://img.test/logo.png' }),
        fullScan: { status: 'not_verified' },
        quickScan: { status: 'not_scanned' },
      };

      const dto = TokenScanResponseDto.fromDomain(data);

      expect(dto.address).toBe('abc123');
      expect(dto.name).toBe('TestToken');
      expect(dto.symbol).toBe('TEST');
      expect(dto.image).toBe('https://img.test/logo.png');
      expect(dto.fullScanResult.status).toBe('not_verified');
      expect(dto.quickScanResult.status).toBe('not_scanned');
    });

    it('returns null image when token has no image', () => {
      const data: TokenScanData = {
        token: mockToken({ image: undefined }),
        fullScan: { status: 'not_verified' },
        quickScan: { status: 'not_scanned' },
      };

      const dto = TokenScanResponseDto.fromDomain(data);

      expect(dto.image).toBeNull();
    });
  });
});
