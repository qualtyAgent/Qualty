import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Observable } from 'rxjs';
import { finalize } from 'rxjs/operators';

import { decHttpRequestsInFlight, incHttpRequestsInFlight, observeHttpRequestMetrics } from './http-metrics';

/**
 * Extracts a stable route label from an Express request for use in metrics.
 * Prefers the parameterized route path (e.g. `/api/v1/verifications/:address`)
 * over the raw URL to avoid high-cardinality metric labels.
 */
const resolveRouteLabel = (request: Request): string => {
  if (typeof request.route?.path === 'string') {
    const baseUrl = request.baseUrl ?? '';
    return `${baseUrl}${request.route.path}`;
  }

  if (request.path) return request.path;
  if (request.url) return request.url;

  return 'unknown';
};

/**
 * NestJS interceptor that records HTTP request metrics (duration, status code,
 * in-flight count) for Prometheus scraping. Silently skips `/metrics` requests
 * to avoid counting Prometheus's own scrape traffic.
 */
@Injectable()
export class HttpMetricsInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType<'http'>() !== 'http') return next.handle();

    const httpContext = context.switchToHttp();
    const request = httpContext.getRequest<Request>();
    const response = httpContext.getResponse<Response>();
    const rawPath = request.originalUrl ?? request.url ?? '';

    // Avoid turning Prometheus scrape traffic into noisy app traffic metrics.
    if (rawPath.includes('/metrics')) return next.handle();

    const start = process.hrtime.bigint();
    incHttpRequestsInFlight();

    return next.handle().pipe(
      finalize(() => {
        const end = process.hrtime.bigint();
        const durationMs = Number(end - start) / 1_000_000;
        observeHttpRequestMetrics(request.method, resolveRouteLabel(request), response.statusCode ?? 0, durationMs);
        decHttpRequestsInFlight();
      }),
    );
  }
}
