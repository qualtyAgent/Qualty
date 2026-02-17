import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import { Response } from 'express';

// ====================================================================
// GlobalExceptionFilter — catches all unhandled exceptions for non-SSE
// routes (SSE routes use withSse() from utils/sse.ts instead, because
// @Res() bypasses NestJS's exception filter pipeline).
//
// Two tiers of error handling:
//   1. HttpException (known) → forward the status code + message as-is,
//      log at warn level (these are expected business errors).
//   2. Everything else (unexpected) → log the full stack trace at error
//      level, return a generic 500 so internal details don't leak.
// ====================================================================
@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    // --- Known NestJS errors (400, 404, etc.) → forward as-is ---
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      console.warn(`[HTTP ${status}] ${exception.message}`);
      response.status(status).json({ error: exception.message });
      return;
    }

    // --- Unexpected errors → log full details, return generic 500 ---
    console.error('[HTTP 500] Unexpected error:', exception);
    response.status(500).json({ error: 'Internal server error' });
  }
}
