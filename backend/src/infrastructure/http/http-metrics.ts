/**
 * HTTP-level metrics facades and route normalization helpers.
 *
 * Thin wrappers around the shared `MetricsRecorder` singleton, plus pure
 * functions that sanitize HTTP method/route/status labels to avoid
 * high-cardinality explosions in Prometheus.
 */

import { MetricsRecorder } from '../metrics/metrics';

/**
 * Normalize an HTTP method to an allow-listed uppercase string.
 * Unknown methods become 'OTHER' to prevent cardinality explosions
 * from bots sending garbage HTTP methods.
 *
 * @example
 *   normalizeHttpMethod('get')   // → 'GET'
 *   normalizeHttpMethod('PURGE') // → 'OTHER'
 *   normalizeHttpMethod('')      // → 'UNKNOWN'
 */
export const normalizeHttpMethod = (method: string): string => {
  const normalized = method.trim().toUpperCase();
  if (!normalized) return 'UNKNOWN';
  const allowed = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']);
  return allowed.has(normalized) ? normalized : 'OTHER';
};

/**
 * Normalize a status code to a string, falling back to '000' for invalid values.
 *
 * @example
 *   normalizeStatusCode(200) // → '200'
 *   normalizeStatusCode(NaN) // → '000'
 */
export const normalizeStatusCode = (statusCode: number): string => {
  if (!Number.isFinite(statusCode) || statusCode <= 0) return '000';
  return String(Math.trunc(statusCode));
};

/**
 * Normalize a route path for use as a Prometheus label.
 *
 * Replaces dynamic path segments (numeric IDs, hex hashes, Solana base58
 * addresses, UUIDs) with `:id` so Prometheus doesn't create a unique time
 * series for every distinct address/job. Also strips query strings.
 *
 * @example
 *   normalizeRoute('/api/v1/verifications/7xKXtg2CW87d97TXJSDpbD0jK')
 *   // → '/api/v1/verifications/:id'
 *
 *   normalizeRoute('/api/v1/queue/jobs/550e8400-e29b-41d4-a716-446655440000')
 *   // → '/api/v1/queue/jobs/:id'
 */
export const normalizeRoute = (route: string): string => {
  // Strip query string before processing segments
  const noQuery = (route || 'unknown').split('?')[0];
  const cleanRoute = noQuery
    .split('/')
    .map((segment) => {
      if (!segment) return segment;
      // Pure numeric (e.g. pagination offsets, numeric IDs)
      if (/^\d+$/.test(segment)) return ':id';
      // Hex string ≥8 chars (e.g. transaction hashes, short IDs)
      if (/^[0-9a-fA-F]{8,}$/.test(segment)) return ':id';
      // Base58 string ≥24 chars (Solana addresses — excludes 0, O, I, l)
      if (/^[1-9A-HJ-NP-Za-km-z]{24,}$/.test(segment)) return ':id';
      // UUID v4 with hyphens (e.g. BullMQ job IDs from randomUUID())
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment)) return ':id';
      return segment;
    })
    .join('/');

  // Cap at 160 chars to prevent extremely long paths from bloating labels
  return cleanRoute.slice(0, 160);
};

/** Record an HTTP request's method, route, status code, and duration in the metrics store. */
/* v8 ignore next 13 — thin delegates to MetricsRecorder, tested via interceptor integration */
export const observeHttpRequestMetrics = (
  method: string,
  route: string,
  statusCode: number,
  durationMs: number,
): void => {
  MetricsRecorder.getInstance().observeHttpRequest(
    normalizeHttpMethod(method),
    normalizeRoute(route),
    normalizeStatusCode(statusCode),
    durationMs,
  );
};

/** Increment the in-flight HTTP request gauge. */
/* v8 ignore next 3 */
export const incHttpRequestsInFlight = (): void => {
  MetricsRecorder.getInstance().incHttpInFlight();
};

/** Decrement the in-flight HTTP request gauge. */
/* v8 ignore next 3 */
export const decHttpRequestsInFlight = (): void => {
  MetricsRecorder.getInstance().decHttpInFlight();
};
