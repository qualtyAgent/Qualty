import { HttpException, Logger } from '@nestjs/common';
import { Response } from 'express';

import { LogFn } from '../types/common';
import { SseContext } from './sse-context';

/** SSE event carrying a progress log message for the frontend. */
export interface SseLogEvent {
  type: 'log';
  message: string;
}

/** SSE event carrying the final result payload, sent once at the end. */
export interface SseResultEvent<TResult> {
  type: 'result';
  data: TResult;
}

/** Discriminated union of all SSE event shapes. */
export type SseEvent<TResult> = SseLogEvent | SseResultEvent<TResult>;

/** Handle returned by {@link setupSse} for sending log and result events. */
export interface SseStream<TResult> {
  sendLog: LogFn;
  sendResult: (data: TResult) => void;
}

const logger = new Logger('SSE');

/** Serialize an SSE event and write it to the response in `data:` format. */
const writeEvent = <TResult>(res: Response, event: SseEvent<TResult>): void => {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
};

/**
 * Initialize SSE headers on the response and return `sendLog` / `sendResult`
 * helpers. Tracks connection state so writes after client disconnect are no-ops.
 */
export const setupSse = <TResult>(res: Response): SseStream<TResult> => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });

  let closed = false;

  res.on('close', () => {
    closed = true;
  });

  const sendLog: LogFn = (message: string) => {
    if (closed) return;
    writeEvent(res, { type: 'log', message });
  };

  const sendResult = (data: TResult) => {
    if (closed) return;

    writeEvent(res, { type: 'result', data });
    res.end();
    closed = true;
  };

  return { sendLog, sendResult };
};

/**
 * Wraps an SSE handler with automatic error handling. Controllers call this
 * instead of manually setting up try/catch. Known `HttpException`s get a clean
 * warn-level log, while unexpected errors get a full stack trace in the console.
 */
export const withSse = async <TResult>(
  res: Response,
  handler: (stream: SseStream<TResult>) => Promise<void>,
): Promise<void> => {
  // Set up the SSE stream (headers, sendLog, sendResult)
  const stream = setupSse<TResult>(res);

  try {
    // Run the controller's actual logic inside the SSE context so that any
    // downstream service can call SseContext.getInstance().sendLog() without
    // needing sendLog passed as a parameter.
    await SseContext.getInstance().run(stream.sendLog, () => handler(stream));
  } catch (err: unknown) {
    // --- Known errors (HttpException) → clean message, warn-level log ---
    if (err instanceof HttpException) {
      const message = err.message;
      logger.warn(`Expected error: ${message}`);
      stream.sendLog(`Error: ${message}`);
      stream.sendResult({ error: message } as TResult);
      return;
    }

    // --- Unexpected errors → full stack in logs, message sent to client ---
    const message = err instanceof Error ? err.message : String(err);
    logger.error('Unexpected error:', err);
    stream.sendLog(`Error: ${message}`);
    stream.sendResult({ error: message } as TResult);
  }
};
