import {
  classifyClientErrorStatus,
  partitionClientErrors,
} from '../../src/services/browser-agent/tools/clientErrorPolicy';

describe('clientErrorPolicy', () => {
  test('classifies nuanced client error statuses', () => {
    expect(classifyClientErrorStatus(401)).toBe('auth_required');
    expect(classifyClientErrorStatus(403)).toBe('auth_required');
    expect(classifyClientErrorStatus(404)).toBe('not_found');
    expect(classifyClientErrorStatus(409)).toBe('validation_or_conflict');
    expect(classifyClientErrorStatus(422)).toBe('validation_or_conflict');
    expect(classifyClientErrorStatus(429)).toBe('rate_limited');
    expect(classifyClientErrorStatus(400)).toBe('generic_client_error');
    expect(classifyClientErrorStatus(405)).toBe('generic_client_error');
    expect(classifyClientErrorStatus(500)).toBe(null);
    expect(classifyClientErrorStatus(200)).toBe(null);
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
    expect(partitioned.authRequired.length).toBe(2);
    expect(partitioned.notFound.length).toBe(1);
    expect(partitioned.validationOrConflict.length).toBe(2);
    expect(partitioned.rateLimited.length).toBe(1);
    expect(partitioned.genericClient.length).toBe(2);
  });
});
