import { SprintEntity } from '../../src/sprinter/sprint.entity';
import { mockTokenEntity } from '../mocks/factories';

describe('SprintEntity', () => {
  describe('toSprintResult()', () => {
    test('converts entity to SprintResult with all fields', () => {
      const entity = Object.assign(new SprintEntity(), {
        id: 'sprint-uuid-123',
        checks: [
          { type: 'ca', status: 'match', summary: 'CA found', expected: 'abc', found: 'abc' },
          { type: 'social_twitter', status: 'not_found', summary: 'No links' },
        ],
        pagesVisited: ['https://example.com', 'https://example.com/docs'],
        siteUnreachable: false,
        durationMs: 5432.1,
        error: null,
        domainCheckResult: { passed: true, domainType: 'custom' },
        token: mockTokenEntity(),
      });

      const result = entity.toSprintResult();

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
      const entity = Object.assign(new SprintEntity(), {
        checks: [],
        pagesVisited: [],
        siteUnreachable: true,
        durationMs: 100,
        error: 'Site unreachable',
        domainCheckResult: null,
        token: mockTokenEntity(),
      });

      const result = entity.toSprintResult();

      expect(result.domainCheckResult).toBeNull();
      expect(result.error).toBe('Site unreachable');
      expect(result.siteUnreachable).toBe(true);
    });

    test('maps undefined domainCheckResult to null', () => {
      const entity = Object.assign(new SprintEntity(), {
        checks: [],
        pagesVisited: [],
        siteUnreachable: false,
        durationMs: 0,
        error: null,
        domainCheckResult: undefined,
        token: mockTokenEntity(),
      });

      const result = entity.toSprintResult();

      expect(result.domainCheckResult).toBeNull();
    });
  });
});
