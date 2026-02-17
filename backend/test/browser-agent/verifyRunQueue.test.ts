import assert from 'node:assert/strict';
import test from 'node:test';

import { VerifyRunQueue } from '../../src/services/browser-agent/queue/verifyRunQueue';

test('normalizes invalid concurrency values and still executes tasks', async () => {
  const queue = new VerifyRunQueue(Number.NaN as unknown as number);

  const result = await queue.enqueue('run-1', async () => ({
    verified: [],
    stepsUsed: 0,
    totalTimeMs: 1,
    runId: 'run-1',
  }));

  assert.equal(result.runId, 'run-1');
  assert.equal(queue.pending(), 0);
});
