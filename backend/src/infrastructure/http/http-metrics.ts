/**
 * HTTP-level metrics facades — thin wrappers around the shared metrics singleton.
 *
 * These live here (alongside the interceptor that calls them) rather than in
 * `browser-agent/metrics.ts` because they're generic server observability,
 * not verification-specific. The underlying storage and Prometheus rendering
 * still happens in the `BrowserAgentMetrics` class.
 */

import { getBrowserAgentMetrics } from '../../services/browser-agent/metrics';

/** Normalize an HTTP method to an allow-listed uppercase string (GET, POST, etc.). */
const normalizeHttpMethod = (method: string): string => {
  const normalized = method.trim().toUpperCase();
  if (!normalized) return 'UNKNOWN';
  const allowed = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']);
  return allowed.has(normalized) ? normalized : 'OTHER';
};

/** Normalize a status code to a string, falling back to '000' for invalid values. */
const normalizeStatusCode = (statusCode: number): string => {
  if (!Number.isFinite(statusCode) || statusCode <= 0) return '000';
  return String(Math.trunc(statusCode));
};

/**
 * Normalize a route path for use as a Prometheus label. Replaces numeric and
 * hex-like path segments with `:id` to avoid high-cardinality labels, and
 * strips query strings.
 */
const normalizeRoute = (route: string): string => {
  const noQuery = (route || 'unknown').split('?')[0];
  const cleanRoute = noQuery
    .split('/')
    .map((segment) => {
      if (!segment) return segment;
      if (/^\d+$/.test(segment)) return ':id';
      if (/^[0-9a-fA-F]{8,}$/.test(segment)) return ':id';
      if (/^[1-9A-HJ-NP-Za-km-z]{24,}$/.test(segment)) return ':id';
      return segment;
    })
    .join('/');

  return cleanRoute.slice(0, 160) || 'unknown';
};

/** Record an HTTP request's method, route, status code, and duration in the metrics store. */
export const observeHttpRequestMetrics = (
  method: string,
  route: string,
  statusCode: number,
  durationMs: number,
): void => {
  getBrowserAgentMetrics().observeHttpRequest(
    normalizeHttpMethod(method),
    normalizeRoute(route),
    normalizeStatusCode(statusCode),
    durationMs,
  );
};

/** Increment the in-flight HTTP request gauge. */
export const incHttpRequestsInFlight = (): void => {
  getBrowserAgentMetrics().incHttpInFlight();
};

/** Decrement the in-flight HTTP request gauge. */
export const decHttpRequestsInFlight = (): void => {
  getBrowserAgentMetrics().decHttpInFlight();
};
