import { HttpException } from '@nestjs/common';
import { Response } from 'express';

import { LogFn } from '../types/common';

export interface SseLogEvent {
  type: 'log';
  message: string;
}

export interface SseResultEvent<TResult> {
  type: 'result';
  data: TResult;
}

export type SseEvent<TResult> = SseLogEvent | SseResultEvent<TResult>;

export interface SseStream<TResult> {
  sendLog: LogFn;
  sendResult: (data: TResult) => void;
}

const writeEvent = <TResult>(res: Response, event: SseEvent<TResult>): void => {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
};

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

// ====================================================================
// withSse — wraps an SSE handler with automatic error handling.
// Controllers call this instead of manually setting up try/catch.
// Known NestJS errors (HttpException) get a clean warn-level log,
// while unexpected errors get a full stack trace in the console.
// ====================================================================
export const withSse = async <TResult>(
  res: Response,
  handler: (stream: SseStream<TResult>) => Promise<void>,
): Promise<void> => {
  // Set up the SSE stream (headers, sendLog, sendResult)
  const stream = setupSse<TResult>(res);

  try {
    // Run the controller's actual logic
    await handler(stream);
  } catch (err: unknown) {
    // --- Known errors (HttpException) → clean message, warn-level log ---
    if (err instanceof HttpException) {
      const message = err.message;
      console.warn(`[SSE] Expected error: ${message}`);
      stream.sendLog(`Error: ${message}`);
      stream.sendResult({ error: message } as TResult);
      return;
    }

    // --- Unexpected errors → full stack in logs, message sent to client ---
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[SSE] Unexpected error:`, err);
    stream.sendLog(`Error: ${message}`);
    stream.sendResult({ error: message } as TResult);
  }
};
