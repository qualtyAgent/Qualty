import assert from 'node:assert/strict';
import test from 'node:test';

import { classifyClaimTypes } from '../../src/services/browser-agent/claimClassifier';

test('classifies API claims', () => {
  const types = classifyClaimTypes({
    claim: 'Public API exists',
    pass_condition: 'GET /api/v1/repos returns JSON response',
  });
  assert.equal(types.includes('api'), true);
});

test('classifies realtime claims as realtime + ui', () => {
  const types = classifyClaimTypes({
    claim: 'Live feed updates in realtime',
    pass_condition: 'WebSocket stream shows new events',
  });
  assert.deepEqual([...types].sort(), ['realtime', 'ui'].sort());
});

test('defaults to ui when no strong hints', () => {
  const types = classifyClaimTypes({
    claim: 'Platform is usable',
    pass_condition: 'User can navigate and complete workflow',
  });
  assert.deepEqual(types, ['ui']);
});

test('does not classify generic ui wording as api', () => {
  const types = classifyClaimTypes({
    claim: 'Onboarding dashboard',
    pass_condition: 'Pass if user can get started from dashboard and post a comment in UI',
  });
  assert.equal(types.includes('api'), false);
  assert.equal(types.includes('ui'), true);
});
