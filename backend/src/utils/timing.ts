// ============================================
// timing.ts — Reusable async timing wrapper and reliability event logger
// ============================================
// Provides one utility used across the entire scan pipeline:
//
//   - withTiming(name, fn, options?) — Generic async wrapper that:
//      - Measures high-resolution duration via performance.now()
//      - Optionally enforces a timeout with proper AbortController cleanup
//      - Logs duration to console and optionally to SSE stream
//
// WHY THIS EXISTS:
//   The scan pipeline has 7+ major stages (token fetch, claim extraction,
//   preflight, wallet funding, investigation, judge, reclaim). Before this
//   utility, each stage used ad-hoc Date.now() timing scattered across files.
//   withTiming() centralizes instrumentation into a single reusable wrapper.
//
// CRITICAL DESIGN DECISIONS:
//   - Uses perf_hooks performance.now() for monotonic high-resolution timing
//     (unaffected by system clock adjustments, microsecond precision)
//   - AbortController-based timeout cleanup prevents Promise.race memory leaks
//     (INST-03 requirement — the losing branch is always aborted)
//   - Console format: "[Timing] name: 420ms" (human-readable, grep-friendly)

import { performance } from 'perf_hooks';

// ============================================
// Types
// ============================================

/**
 * Options for the withTiming() wrapper.
 *
 * All fields are optional — calling withTiming(name, fn) with no options
 * still provides console timing and reliability logging.
 */
export interface TimingOptions {
  /** SSE sendLog callback — when provided, timing is streamed to the frontend */
  sendLog?: (message: string) => void;

  /** Timeout in milliseconds — if the operation exceeds this, it rejects with a timeout error */
  timeoutMs?: number;

  /**
   * Human-readable label for the SSE log message.
   * Example: sseLabel="Token fetched" → SSE receives "Token fetched (420ms)"
   * If not provided, no SSE message is sent (even if sendLog is provided).
   */
  sseLabel?: string;
}

// ============================================
// withTiming — Generic async timing wrapper with optional timeout
// ============================================
// This is the primary export. Every pipeline stage wraps its core operation
// with withTiming() to get automatic timing, logging, and optional timeout.
//
// How it works:
//   1. Records start time via performance.now() (monotonic clock)
//   2. If timeoutMs is set: creates AbortController, races fn vs timeout
//   3. If timeoutMs is NOT set: just awaits fn()
//   4. In the finally block (always runs): computes duration, logs everywhere
//
// The AbortController pattern ensures no Promise.race memory leaks:
//   - The timeout callback calls abort() before rejecting → fn's signal fires
//   - The finally block calls clearTimeout() → timeout callback never fires after success
//   - fn receives the AbortSignal so it can check signal.aborted and clean up

/**
 * Wraps an async operation with high-resolution timing and optional timeout.
 *
 * TIMING: Uses performance.now() from perf_hooks for monotonic, sub-millisecond timing.
 * LOGGING: Logs to console in format "[Timing] name: 420ms" (or "1.2s" for >=1s).
 *          If sendLog + sseLabel are provided, also sends "Label (420ms)" via SSE.
 * TIMEOUT: If timeoutMs is set, races the operation against a timeout promise.
 *          On timeout: aborts the operation via AbortController, then rejects.
 * CLEANUP: The finally block always clears the timeout timer and logs duration,
 *          even if the operation threw or timed out (INST-03 requirement).
 *
 * @param name - Stage name for console logs (snake_case, e.g., "token_fetch")
 * @param fn - The async operation to time. Receives an optional AbortSignal
 *             that the operation should respect for cancellation cleanup.
 * @param options - Optional: sendLog callback, timeoutMs, sseLabel
 * @returns The result of fn()
 * @throws The original error from fn(), or a timeout error
 *
 * @example
 * // Simple timing (no timeout):
 * const token = await withTiming('token_fetch', async () => {
 *   return fetchToken(address);
 * }, { sendLog, sseLabel: 'Token fetched' });
 *
 * @example
 * // With timeout and abort signal:
 * await withTiming('wallet_funding', async (signal) => {
 *   return fundWallet(session, signal);
 * }, { timeoutMs: 15_000, sendLog, sseLabel: 'Wallet funded' });
 */
export async function withTiming<T>(
  name: string,
  fn: (signal?: AbortSignal) => Promise<T>,
  options?: TimingOptions,
): Promise<T> {
  // Record the start time using the monotonic high-resolution clock.
  // performance.now() returns milliseconds with sub-millisecond precision.
  // Unlike Date.now(), it's never affected by system clock adjustments.
  const start = performance.now();

  // Create an AbortController only if a timeout is requested.
  // The AbortController provides an AbortSignal that:
  //   - Gets passed to fn() so it can check signal.aborted
  //   - Gets triggered when the timeout fires (to cancel fn's work)
  //   - Gets triggered in the finally block (to cancel the timeout if fn wins)
  const abortController = options?.timeoutMs ? new AbortController() : undefined;

  // Track the timeout timer ID so we can clear it in the finally block.
  // This prevents the timeout callback from firing after fn() succeeds (Pitfall #4).
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  try {
    // ---- Branch: With timeout ----
    // If timeoutMs is provided, race the operation against a timeout promise.
    // The AbortController ensures the loser is properly cleaned up.
    if (options?.timeoutMs && abortController) {
      const result = await Promise.race([
        // Path A: The actual operation. Receives the AbortSignal so it can
        // check signal.aborted and stop early if the timeout fires first.
        fn(abortController.signal),

        // Path B: The timeout promise. Rejects after timeoutMs milliseconds.
        // Before rejecting, it calls abort() on the controller to signal fn()
        // that it should stop its work (e.g., cancel HTTP requests, close streams).
        new Promise<never>((_resolve, reject) => {
          timeoutId = setTimeout(() => {
            // Abort first, then reject — this ensures fn() sees the abort signal
            // BEFORE the promise chain processes the rejection.
            abortController.abort();
            reject(new Error(`${name} timed out after ${options.timeoutMs}ms`));
          }, options.timeoutMs);
        }),
      ]);

      return result;
    }

    // ---- Branch: No timeout ----
    // Simple case: just await the function, no racing needed.
    // No AbortSignal is passed because there's nothing to abort.
    return await fn();
  } finally {
    // ---- Cleanup (always runs) ----
    // This block executes whether fn() succeeded, threw, or timed out.

    // CRITICAL (INST-03): Clear the timeout timer if fn() won the race.
    // Without this, the setTimeout callback would fire after fn() succeeded,
    // calling abort() on an already-resolved promise and potentially logging
    // spurious "timed out" errors.
    if (timeoutId) {
      clearTimeout(timeoutId);
    }

    // Compute the duration in milliseconds (rounded to whole ms).
    // performance.now() returns a DOMHighResTimeStamp — the diff gives us
    // the elapsed time since start, unaffected by system clock changes.
    const durationMs = Math.round(performance.now() - start);

    // Format the duration for human readability:
    //   - Under 1 second: "420ms" (milliseconds)
    //   - 1 second or more: "1.2s" (seconds with one decimal)
    const formatted = durationMs >= 1000 ? `${(durationMs / 1000).toFixed(1)}s` : `${durationMs}ms`;

    // Log to console in a grep-friendly format.
    // Example: "[Timing] token_fetch: 420ms"
    console.log(`[Timing] ${name}: ${formatted}`);

    // If an SSE callback and label are provided, send the timing to the frontend.
    // Example: sendLog("Token fetched (420ms)")
    // This weaves timing into the existing progress log flow (per locked decision:
    // no separate timing summary event — timing is inline with progress).
    if (options?.sendLog && options.sseLabel) {
      options.sendLog(`${options.sseLabel} (${formatted})`);
    }
  }
}
