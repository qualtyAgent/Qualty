import assert from 'node:assert/strict';
import test from 'node:test';

import {
  classifyClientErrorStatus,
  partitionClientErrors,
} from '../../src/services/browser-agent/tools/clientErrorPolicy';

test('classifies nuanced client error statuses', () => {
  assert.equal(classifyClientErrorStatus(401), 'auth_required');
  assert.equal(classifyClientErrorStatus(403), 'auth_required');
  assert.equal(classifyClientErrorStatus(404), 'not_found');
  assert.equal(classifyClientErrorStatus(409), 'validation_or_conflict');
  assert.equal(classifyClientErrorStatus(422), 'validation_or_conflict');
  assert.equal(classifyClientErrorStatus(429), 'rate_limited');
  assert.equal(classifyClientErrorStatus(400), 'generic_client_error');
  assert.equal(classifyClientErrorStatus(405), 'generic_client_error');
  assert.equal(classifyClientErrorStatus(500), null);
  assert.equal(classifyClientErrorStatus(200), null);
});

test('partitions client calls by semantic bucket', () => {
  const calls = [
    { status: 401 },
    { status: 403 },
    { status: 404 },
    { status: 409 },
    { status: 422 },
    { status: 429 },
    { status: 400 },
    { status: 405 },
  ];

  const partitioned = partitionClientErrors(calls);
  assert.equal(partitioned.authRequired.length, 2);
  assert.equal(partitioned.notFound.length, 1);
  assert.equal(partitioned.validationOrConflict.length, 2);
  assert.equal(partitioned.rateLimited.length, 1);
  assert.equal(partitioned.genericClient.length, 2);
});
