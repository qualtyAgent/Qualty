import assert from 'node:assert/strict';
import test from 'node:test';

import { hasExpectedEvidenceDelta, isExecutableJudgeFeedback } from '../../src/services/browser-agent/retryPolicy';

test('accepts executable feedback with evidence delta language', () => {
  const feedback = 'Click the Generate button, then verify API response payload and output URL.';
  assert.equal(isExecutableJudgeFeedback(feedback), true);
  assert.equal(hasExpectedEvidenceDelta(feedback), true);
});

test('rejects non-executable generic feedback', () => {
  const feedback = 'Try harder and keep investigating.';
  assert.equal(isExecutableJudgeFeedback(feedback), false);
  assert.equal(hasExpectedEvidenceDelta(feedback), false);
});
