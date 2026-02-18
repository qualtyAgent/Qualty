import { VerifyRunQueue } from '../../src/services/browser-agent/queue/verifyRunQueue';

describe('VerifyRunQueue', () => {
  test('normalizes invalid concurrency values and still executes tasks', async () => {
    const queue = new VerifyRunQueue(Number.NaN as unknown as number);

    const result = await queue.enqueue('run-1', async () => ({
      verified: [],
      stepsUsed: 0,
      totalTimeMs: 1,
      runId: 'run-1',
    }));

    expect(result.runId).toBe('run-1');
    expect(queue.pending()).toBe(0);
  });
});
