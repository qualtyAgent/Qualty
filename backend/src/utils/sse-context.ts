/**
 * Request-scoped SSE logging via AsyncLocalStorage.
 *
 * HOW THIS WORKS:
 * AsyncLocalStorage is a Node.js built-in that stores data scoped to the
 * current async execution chain. Think of it as "thread-local storage"
 * for async/await code. When the controller starts handling a request,
 * {@link SseContext.run} stores the SSE sendLog callback. Any code
 * running inside that callback chain — no matter how many layers deep —
 * can call {@link SseContext.sendLog} and it automatically finds the
 * right SSE stream for the current request.
 *
 * WHY THIS EXISTS:
 * Before this, sendLog was passed as a function parameter through
 * 4+ layers (Controller → Pipeline → ClaimService → TwitterAgent →
 * socialData). This singleton eliminates that parameter drilling
 * while keeping each request's log stream isolated.
 *
 * OUTSIDE SSE CONTEXT:
 * When called outside an SSE request (e.g. from a BullMQ queue processor
 * or background task), {@link SseContext.sendLog} is a silent no-op.
 * Services don't need to know whether they're running inside an SSE
 * request or not.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

import { LogFn } from '../types/common';

/** Shape of the per-request context stored in AsyncLocalStorage. */
interface SseStore {
  sendLog: LogFn;
}

/**
 * Singleton service that provides request-scoped SSE logging.
 *
 * Uses Node.js AsyncLocalStorage under the hood — each concurrent SSE
 * request gets its own isolated store, so overlapping requests never
 * cross-contaminate their log streams.
 *
 * @example
 * // In sse.ts (once per request):
 * await SseContext.getInstance().run(stream.sendLog, async () => {
 *   await pipelineService.run(address, force);
 * });
 *
 * // In any downstream service (no parameter needed):
 * SseContext.getInstance().sendLog('Preparing token data');
 */
export class SseContext {
  private static instance: SseContext;

  /** The underlying async-local store. One instance shared across the app. */
  private asyncLocalStorage: AsyncLocalStorage<SseStore>;

  private constructor() {
    this.asyncLocalStorage = new AsyncLocalStorage<SseStore>();
  }

  /** Returns the singleton instance, creating it on first call. */
  static getInstance(): SseContext {
    if (!SseContext.instance) {
      SseContext.instance = new SseContext();
    }
    return SseContext.instance;
  }

  /**
   * Runs an async function with the given sendLog callback available
   * to all code in the async chain via {@link sendLog}.
   *
   * Called once per SSE request inside `withSse()` in `sse.ts`.
   * Everything that runs inside `fn` (and everything it awaits) can
   * call `sendLog()` without receiving it as a parameter.
   *
   * @param logFn - The SSE stream's sendLog callback.
   * @param fn    - The async handler to run within the SSE context.
   * @returns Whatever `fn()` returns.
   */
  run<T>(logFn: LogFn, fn: () => T): T {
    return this.asyncLocalStorage.run({ sendLog: logFn }, fn);
  }

  /**
   * Sends a user-friendly log message to the current request's SSE stream.
   *
   * Safe to call from anywhere inside a {@link run} chain. If called
   * outside an SSE context (e.g. from a queue processor or background
   * task), the message is silently dropped — this is intentional so
   * services don't need to care whether they're in an SSE request or not.
   *
   * @param message - User-friendly message displayed in the frontend activity panel.
   */
  sendLog(message: string): void {
    const store = this.asyncLocalStorage.getStore();
    if (store) {
      store.sendLog(message);
    }
    // No store = not inside an SSE request (e.g. queue processor).
    // Silently drop the message — this is by design.
  }
}
