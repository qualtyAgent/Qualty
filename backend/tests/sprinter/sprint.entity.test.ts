import { toSprintResult, SprintWithToken } from '../../src/sprinter/sprint.converters';
import { mockTokenRow } from '../mocks/factories';

/** Helper — builds a SprintWithToken row for testing. */
const makeSprintRow = (overrides: Partial<SprintWithToken> = {}): SprintWithToken =>
  ({
    id: 'sprint-uuid-123',
    checks: [],
    pagesVisited: [],
    siteUnreachable: false,
    durationMs: 0,
    error: null,
    domainCheckResult: null,
    tokenAddress: 'So1anaAddr3ss',
    token: mockTokenRow(),
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
    ...overrides,
  }) as SprintWithToken;

describe('toSprintResult()', () => {
  test('converts row to SprintResult with all fields', () => {
    const row = makeSprintRow({
      checks: [
        { type: 'ca', status: 'match', summary: 'CA found', expected: 'abc', found: 'abc' },
        { type: 'social_twitter', status: 'not_found', summary: 'No links' },
      ],
      pagesVisited: ['https://example.com', 'https://example.com/docs'],
      durationMs: 5432.1,
      domainCheckResult: { passed: true, domainType: 'custom' },
    });

    const result = toSprintResult(row);

    expect(result.tokenResult?.address).toBe('So1anaAddr3ss');
    expect(result.checks).toHaveLength(2);
    expect(result.checks[0].status).toBe('match');
    expect(result.pagesVisited).toEqual(['https://example.com', 'https://example.com/docs']);
    expect(result.durationMs).toBe(5432.1);
    expect(result.siteUnreachable).toBe(false);
    expect(result.domainCheckResult).toEqual({ passed: true, domainType: 'custom' });
    // null error maps to undefined
    expect(result.error).toBeUndefined();
  });

  test('maps null domainCheckResult to null', () => {
    const row = makeSprintRow({
      siteUnreachable: true,
      durationMs: 100,
      error: 'Site unreachable',
      domainCheckResult: null,
    });

    const result = toSprintResult(row);

    expect(result.domainCheckResult).toBeNull();
    expect(result.error).toBe('Site unreachable');
    expect(result.siteUnreachable).toBe(true);
  });

  test('maps undefined domainCheckResult to null', () => {
    const row = makeSprintRow({ domainCheckResult: undefined as any });

    const result = toSprintResult(row);

    expect(result.domainCheckResult).toBeNull();
  });
});
