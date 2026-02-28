import { normalizeHttpMethod, normalizeRoute, normalizeStatusCode } from '../../src/infrastructure/http/http-metrics';

// ============================================
// normalizeRoute — prevents high-cardinality Prometheus labels
// ============================================
// Every dynamic path segment (Solana addresses, UUIDs, numeric IDs) must
// be replaced with `:id`. If any pattern leaks through, Prometheus creates
// a unique time series per distinct value, which blows up memory and disk.

describe('normalizeRoute', () => {
  // ---- Solana base58 addresses ----

  test('replaces Solana address in verifications path', () => {
    expect(normalizeRoute('/api/v1/verifications/7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr')).toBe(
      '/api/v1/verifications/:id',
    );
  });

  test('replaces Solana address in nested /status path', () => {
    expect(normalizeRoute('/api/v1/verifications/7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr/status')).toBe(
      '/api/v1/verifications/:id/status',
    );
  });

  test('replaces Solana address in nested /report-image path', () => {
    expect(normalizeRoute('/api/v1/verifications/7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr/report-image')).toBe(
      '/api/v1/verifications/:id/report-image',
    );
  });

  // ---- UUIDs (BullMQ job IDs from randomUUID()) ----

  test('replaces UUID v4 in queue jobs path', () => {
    expect(normalizeRoute('/api/v1/queue/jobs/a1b2c3d4-e5f6-7890-abcd-ef1234567890')).toBe(
      '/api/v1/queue/jobs/:id',
    );
  });

  test('replaces uppercase UUID', () => {
    expect(normalizeRoute('/api/v1/queue/jobs/A1B2C3D4-E5F6-7890-ABCD-EF1234567890')).toBe(
      '/api/v1/queue/jobs/:id',
    );
  });

  // ---- Static routes (should NOT be modified) ----

  test('preserves /api/v1/queue', () => {
    expect(normalizeRoute('/api/v1/queue')).toBe('/api/v1/queue');
  });

  test('preserves /api/v1/health', () => {
    expect(normalizeRoute('/api/v1/health')).toBe('/api/v1/health');
  });

  test('preserves /api/v1/metrics', () => {
    expect(normalizeRoute('/api/v1/metrics')).toBe('/api/v1/metrics');
  });

  // ---- Query string stripping ----

  test('strips query string from path with Solana address', () => {
    expect(normalizeRoute('/api/v1/verifications/7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr?force=true')).toBe(
      '/api/v1/verifications/:id',
    );
  });

  test('strips query string from static path', () => {
    expect(normalizeRoute('/api/v1/health?verbose=1')).toBe('/api/v1/health');
  });

  // ---- Pure numeric segments ----

  test('replaces pure numeric segments', () => {
    expect(normalizeRoute('/api/v1/items/12345')).toBe('/api/v1/items/:id');
  });

  // ---- Hex strings ----

  test('replaces long hex string segments (≥8 chars)', () => {
    expect(normalizeRoute('/api/v1/tx/deadbeef01234567')).toBe('/api/v1/tx/:id');
  });

  test('preserves short hex-like strings (<8 chars)', () => {
    expect(normalizeRoute('/api/v1/abcdef')).toBe('/api/v1/abcdef');
  });

  // ---- Edge cases ----

  test('returns "unknown" for empty string', () => {
    expect(normalizeRoute('')).toBe('unknown');
  });

  test('truncates paths longer than 160 characters', () => {
    const longPath = '/api/v1/' + 'a'.repeat(200);
    expect(normalizeRoute(longPath).length).toBeLessThanOrEqual(160);
  });

  test('handles root path', () => {
    expect(normalizeRoute('/')).toBe('/');
  });
});

// ============================================
// normalizeHttpMethod
// ============================================

describe('normalizeHttpMethod', () => {
  test('normalizes lowercase to uppercase', () => {
    expect(normalizeHttpMethod('get')).toBe('GET');
    expect(normalizeHttpMethod('post')).toBe('POST');
  });

  test('passes through standard methods', () => {
    expect(normalizeHttpMethod('GET')).toBe('GET');
    expect(normalizeHttpMethod('POST')).toBe('POST');
    expect(normalizeHttpMethod('PUT')).toBe('PUT');
    expect(normalizeHttpMethod('PATCH')).toBe('PATCH');
    expect(normalizeHttpMethod('DELETE')).toBe('DELETE');
    expect(normalizeHttpMethod('OPTIONS')).toBe('OPTIONS');
    expect(normalizeHttpMethod('HEAD')).toBe('HEAD');
  });

  test('returns OTHER for unknown methods', () => {
    expect(normalizeHttpMethod('PURGE')).toBe('OTHER');
    expect(normalizeHttpMethod('PROPFIND')).toBe('OTHER');
  });

  test('returns UNKNOWN for empty string', () => {
    expect(normalizeHttpMethod('')).toBe('UNKNOWN');
  });

  test('trims whitespace', () => {
    expect(normalizeHttpMethod('  get  ')).toBe('GET');
  });
});

// ============================================
// normalizeStatusCode
// ============================================

describe('normalizeStatusCode', () => {
  test('returns string representation of valid codes', () => {
    expect(normalizeStatusCode(200)).toBe('200');
    expect(normalizeStatusCode(404)).toBe('404');
    expect(normalizeStatusCode(500)).toBe('500');
  });

  test('returns 000 for invalid values', () => {
    expect(normalizeStatusCode(-1)).toBe('000');
    expect(normalizeStatusCode(0)).toBe('000');
    expect(normalizeStatusCode(NaN)).toBe('000');
    expect(normalizeStatusCode(Infinity)).toBe('000');
  });

  test('truncates decimal status codes', () => {
    expect(normalizeStatusCode(200.9)).toBe('200');
  });
});
