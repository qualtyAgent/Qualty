import { ClaimEntity } from '../../src/claim/claim.entity';
import { ClaimPlatform } from '../../src/types/claim';

// ====================================================================
// ClaimEntity tests — lifecycle hooks and conversion methods.
// The @BeforeInsert/@BeforeUpdate decorator hooks aren't triggered in
// unit tests (no TypeORM), so we call normalizeLanes() directly.
// ====================================================================

describe('ClaimEntity', () => {
  // ── normalizeLanes() lifecycle hook ──────────────────────────────

  describe('normalizeLanes()', () => {
    test('no-ops when lanes is empty', () => {
      const entity = new ClaimEntity(0, 'Token swap', 'Pass if swap works', ClaimPlatform.Web, []);

      entity.normalizeLanes();

      expect(entity.lanes).toEqual([]);
    });

    test('passes lanes through normalizeLanes() and stores the result', () => {
      const entity = new ClaimEntity(0, 'Token swap', 'Pass if swap works', ClaimPlatform.Web, ['ui']);

      entity.normalizeLanes();

      // normalizeLanes() should return the same lanes (no invariants to fix)
      expect(entity.lanes).toEqual(['ui']);
    });

    test('adds wallet-connect when wallet-transact is present', () => {
      const entity = new ClaimEntity(0, 'Stake SOL', 'Pass if staking TX succeeds', ClaimPlatform.Web, [
        'wallet-transact',
      ]);

      entity.normalizeLanes();

      // normalizeLanes() adds wallet-connect when wallet-transact is present
      expect(entity.lanes).toContain('wallet-connect');
      expect(entity.lanes).toContain('wallet-transact');
    });

    test('adds external-platform lane for non-web platforms', () => {
      const entity = new ClaimEntity(0, 'Discord bot', 'Pass if bot responds', ClaimPlatform.DiscordBot, ['api']);

      entity.normalizeLanes();

      // normalizeLanes() adds external-platform for non-web platforms
      expect(entity.lanes).toContain('external-platform');
      expect(entity.lanes).toContain('api');
    });
  });

  // ── Constructor defaults ──────────────────────────────────────────

  describe('constructor', () => {
    test('defaults lanes to ["ui"] when not provided', () => {
      const entity = new ClaimEntity(0, 'Token swap', 'Pass if swap works', ClaimPlatform.Web);

      expect(entity.lanes).toEqual(['ui']);
    });

    test('uses provided lanes over default', () => {
      const entity = new ClaimEntity(0, 'Token swap', 'Pass if swap works', ClaimPlatform.Web, ['api', 'realtime']);

      expect(entity.lanes).toEqual(['api', 'realtime']);
    });
  });

  // ── toExtractedClaim() ───────────────────────────────────────────

  describe('toExtractedClaim()', () => {
    test('maps entity fields to ExtractedClaim', () => {
      const entity = new ClaimEntity(0, 'Token swap', 'Pass if swap works', ClaimPlatform.Web, ['ui', 'api']);

      const result = entity.toExtractedClaim();

      expect(result).toEqual({
        claim: 'Token swap',
        passCondition: 'Pass if swap works',
        platform: ClaimPlatform.Web,
        lanes: ['ui', 'api'],
      });
    });

    test('includes default lanes in output', () => {
      const entity = new ClaimEntity(0, 'Token swap', 'Pass if swap works', ClaimPlatform.Web);

      const result = entity.toExtractedClaim();

      expect(result.lanes).toEqual(['ui']);
    });
  });
});
