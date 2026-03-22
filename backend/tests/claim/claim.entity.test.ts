import { toExtractedClaim } from '../../src/claim/claim.converters';
import type { ClaimRow } from '../../src/claim/claim.converters';
import { ClaimPlatform, normalizeLanes } from '../../src/types/claim';

// ====================================================================
// Tests for normalizeLanes() and toExtractedClaim() converter.
// normalizeLanes is a pure function in types/claim.ts.
// toExtractedClaim converts a Drizzle row to ExtractedClaim.
// ====================================================================

/** Helper — builds a minimal ClaimRow for testing. */
const makeClaimRow = (overrides: Partial<ClaimRow> = {}): ClaimRow =>
  ({
    id: 1,
    position: 0,
    claim: 'Token swap',
    passCondition: 'Pass if swap works',
    platform: 'web',
    lanes: ['ui'],
    tokenAddress: 'addr',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  }) as ClaimRow;

describe('normalizeLanes()', () => {
  test('no-ops when lanes is empty', () => {
    const result = normalizeLanes([], ClaimPlatform.Web);
    expect(result).toEqual([]);
  });

  test('passes lanes through unchanged when no invariants need fixing', () => {
    const result = normalizeLanes(['ui'], ClaimPlatform.Web);
    expect(result).toEqual(['ui']);
  });

  test('adds wallet-connect when wallet-transact is present', () => {
    const result = normalizeLanes(['wallet-transact'], ClaimPlatform.Web);
    expect(result).toContain('wallet-connect');
    expect(result).toContain('wallet-transact');
  });

  test('adds external-platform lane for non-web platforms', () => {
    const result = normalizeLanes(['api'], ClaimPlatform.DiscordBot);
    expect(result).toContain('external-platform');
    expect(result).toContain('api');
  });
});

describe('toExtractedClaim()', () => {
  test('maps row fields to ExtractedClaim', () => {
    const row = makeClaimRow({ lanes: ['ui', 'api'] });

    const result = toExtractedClaim(row);

    expect(result).toEqual({
      claim: 'Token swap',
      passCondition: 'Pass if swap works',
      platform: 'web',
      lanes: ['ui', 'api'],
    });
  });

  test('includes default lanes in output', () => {
    const row = makeClaimRow();

    const result = toExtractedClaim(row);

    expect(result.lanes).toEqual(['ui']);
  });
});
