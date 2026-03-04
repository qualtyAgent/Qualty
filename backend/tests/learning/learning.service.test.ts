import { Learning } from '../../src/services/browser-agent/types';
import { LearningService } from '../../src/learning';
import { DynamoDBTable } from '../../src/infrastructure/dynamodb';

// ---- Helpers ----

/** Builds a Learning with sensible defaults. Override any field via `overrides`. */
const mockLearning = (overrides: Partial<Learning> = {}): Learning => ({
  id: 'learn-1',
  created: '2025-01-01T00:00:00.000Z',
  score: 0.8,
  site_pattern: '*.example.com',
  obstacle: 'CAPTCHA on homepage',
  solution: 'Wait for auto-solve',
  proof_sketch: 'Page loaded after 3s',
  claim_keywords: ['captcha', 'homepage'],
  times_used: 5,
  times_succeeded: 3,
  ...overrides,
});

/** Creates a mock DynamoDBTable with all methods stubbed. */
const createMockTable = () =>
  ({
    scan: jest.fn().mockResolvedValue([]),
    get: jest.fn().mockResolvedValue(undefined),
    put: jest.fn().mockResolvedValue(undefined),
    delete: jest.fn().mockResolvedValue(undefined),
    update: jest.fn().mockResolvedValue(undefined),
  }) as unknown as jest.Mocked<DynamoDBTable>;

/** Constructs a LearningService with a mock table. */
const createService = () => {
  const table = createMockTable();
  const service = new LearningService(table);
  return { service, table };
};

// ---- Tests ----

describe('LearningService', () => {
  describe('onModuleInit', () => {
    it('should verify table connectivity by scanning 1 item', async () => {
      const { service, table } = createService();

      await service.onModuleInit();

      expect(table.scan).toHaveBeenCalledWith(1);
    });

    it('should propagate errors if table is unreachable', async () => {
      const { service, table } = createService();
      table.scan.mockRejectedValue(new Error('Connection refused'));

      await expect(service.onModuleInit()).rejects.toThrow('Connection refused');
    });
  });

  describe('findAll', () => {
    it('should return learnings sorted by score descending', async () => {
      const { service, table } = createService();
      const low = mockLearning({ id: 'low', score: 0.3 });
      const high = mockLearning({ id: 'high', score: 0.9 });
      const mid = mockLearning({ id: 'mid', score: 0.6 });
      // DynamoDB returns items in arbitrary order.
      table.scan.mockResolvedValue([low, high, mid]);

      const result = await service.findAll();

      expect(result.map((l) => l.id)).toEqual(['high', 'mid', 'low']);
    });

    it('should return empty array when table is empty', async () => {
      const { service, table } = createService();
      table.scan.mockResolvedValue([]);

      const result = await service.findAll();

      expect(result).toEqual([]);
    });
  });

  describe('save', () => {
    it('should put a new learning with a UUID', async () => {
      const { service, table } = createService();
      // Table has room (0 items) — no eviction needed.
      table.scan.mockResolvedValue([]);

      const learning = mockLearning();
      await service.save(learning);

      expect(table.put).toHaveBeenCalledWith(
        expect.objectContaining({
          score: learning.score,
          site_pattern: learning.site_pattern,
          obstacle: learning.obstacle,
          solution: learning.solution,
          proof_sketch: learning.proof_sketch,
          claim_keywords: learning.claim_keywords,
          times_used: learning.times_used,
          times_succeeded: learning.times_succeeded,
        }),
      );
      // id should be a UUID (36 chars with dashes).
      const putCall = table.put.mock.calls[0][0];
      expect(putCall.id).toMatch(/^[0-9a-f-]{36}$/);
      // created should be an ISO string.
      expect(putCall.created).toBeDefined();
    });

    it('should evict the lowest-scored learning when at max capacity (50)', async () => {
      const { service, table } = createService();
      // Build 50 learnings — sorted desc by findAll(), so last is lowest.
      const learnings = Array.from({ length: 50 }, (_, i) =>
        mockLearning({ id: `learn-${i}`, score: 1.0 - i * 0.01 }),
      );
      table.scan.mockResolvedValue(learnings);

      await service.save(mockLearning({ id: 'new-one' }));

      // Should delete the lowest-scored one (learn-49, score 0.51).
      expect(table.delete).toHaveBeenCalledWith('learn-49');
      // Should still insert the new one.
      expect(table.put).toHaveBeenCalled();
    });

    it('should not evict when under capacity', async () => {
      const { service, table } = createService();
      table.scan.mockResolvedValue([mockLearning()]);

      await service.save(mockLearning({ id: 'new-one' }));

      expect(table.delete).not.toHaveBeenCalled();
      expect(table.put).toHaveBeenCalled();
    });
  });

  describe('updateScore', () => {
    it('should boost score by 0.2 on success', async () => {
      const { service, table } = createService();
      table.get.mockResolvedValue(mockLearning({ id: 'x', score: 0.5 }));

      await service.updateScore('x', true);

      // Should update with boosted score (0.5 + 0.2 = 0.7).
      expect(table.update).toHaveBeenCalledWith(
        'x',
        'SET score = :newScore, times_used = times_used + :one, times_succeeded = times_succeeded + :one',
        { ':newScore': 0.7, ':one': 1 },
      );
    });

    it('should decay score by 0.3 on failure', async () => {
      const { service, table } = createService();
      table.get.mockResolvedValue(mockLearning({ id: 'x', score: 0.8 }));

      await service.updateScore('x', false);

      // Should update with decayed score (0.8 - 0.3 = 0.5).
      expect(table.update).toHaveBeenCalledWith('x', 'SET score = :newScore, times_used = times_used + :one', {
        ':newScore': 0.5,
        ':one': 1,
      });
    });

    it('should prune the learning if score drops below 0.2', async () => {
      const { service, table } = createService();
      // Score 0.3 - 0.3 decay = 0.0 → below MIN_SCORE (0.2), should delete.
      table.get.mockResolvedValue(mockLearning({ id: 'x', score: 0.3 }));

      await service.updateScore('x', false);

      expect(table.delete).toHaveBeenCalledWith('x');
      expect(table.update).not.toHaveBeenCalled();
    });

    it('should no-op if the learning does not exist', async () => {
      const { service, table } = createService();
      table.get.mockResolvedValue(undefined);

      await service.updateScore('nonexistent', true);

      expect(table.delete).not.toHaveBeenCalled();
      expect(table.update).not.toHaveBeenCalled();
    });
  });
});
