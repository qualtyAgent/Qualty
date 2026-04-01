import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { Request, Response } from 'express';

/**
 * Catches all unhandled exceptions for non-SSE routes. SSE routes use
 * `withSse()` from `utils/sse.ts` instead, because `@Res()` bypasses
 * NestJS's exception filter pipeline.
 *
 * Two tiers of error handling:
 * 1. `HttpException` (known) → forward the status code + message as-is,
 *    log at warn level (expected business errors).
 * 2. Everything else (unexpected) → log the full stack trace at error
 *    level, return a generic 500 so internal details don't leak.
 */
@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();
    const response = ctx.getResponse<Response>();
    const route = `${request.method} ${request.url}`;

    // Known NestJS errors (400, 404, etc.) → forward as-is.
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      this.logger.warn(`${route} → ${status}: ${exception.message}`);
      response.status(status).json({ error: exception.message });
      return;
    }

    // Unexpected errors → log full details, return generic 500.
    this.logger.error(`${route} → 500: Unexpected error`, exception);
    response.status(500).json({ error: 'Internal server error' });
  }
}
