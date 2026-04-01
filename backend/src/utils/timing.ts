/**
 * Reusable async timing wrapper used across the entire scan pipeline.
 *
 * WHY THIS EXISTS:
 * The scan pipeline has 7+ major stages (token fetch, claim extraction,
 * preflight, wallet funding, investigation, judge, reclaim). Before this
 * utility, each stage used ad-hoc `Date.now()` timing scattered across files.
 * `withTiming()` centralizes instrumentation into a single reusable wrapper.
 *
 * CRITICAL DESIGN DECISIONS:
 * - Uses `performance.now()` for monotonic high-resolution timing
 *   (unaffected by system clock adjustments, microsecond precision)
 * - `AbortController`-based timeout cleanup prevents `Promise.race` memory leaks
 *   (INST-03 requirement — the losing branch is always aborted)
 * - Console format: `[Timing] name: 420ms` (human-readable, grep-friendly)
 *
 * @module
 */

/**
 * Options for the withTiming() wrapper.
 *
 * All fields are optional — calling withTiming(name, fn) with no options
 * still provides console timing and reliability logging.
 */
export interface TimingOptions {
  /** Log callback — when provided, a human-readable timing line is sent on completion */
  sendLog?: (message: string) => void;

  /** Timeout in milliseconds — if the operation exceeds this, it rejects with a timeout error */
  timeoutMs?: number;

  /**
   * Human-readable label for the log message.
   * Example: label="Token fetched" → sendLog receives "Token fetched (420ms)"
   * If not provided, no log message is sent (even if sendLog is provided).
   */
  label?: string;
}

/**
 * Wraps an async operation with high-resolution timing and optional timeout.
 *
 * TIMING: Uses performance.now() for monotonic, sub-millisecond timing.
 * LOGGING: Logs to console in format "[Timing] name: 420ms" (or "1.2s" for >=1s).
 *          If sendLog + label are provided, also sends "Label (420ms)" via the callback.
 * TIMEOUT: If timeoutMs is set, races the operation against a timeout promise.
 *          On timeout: aborts the operation via AbortController, then rejects.
 * CLEANUP: The finally block always clears the timeout timer and logs duration,
 *          even if the operation threw or timed out (INST-03 requirement).
 *
 * @param name - Stage name for console logs (snake_case, e.g., "token_fetch")
 * @param fn - The async operation to time. Receives an optional AbortSignal
 *             that the operation should respect for cancellation cleanup.
 * @param options - Optional: sendLog callback, timeoutMs, label
 * @returns The result of fn()
 * @throws The original error from fn(), or a timeout error
 *
 * @example
 * // Simple timing (no timeout):
 * const token = await withTiming('token_fetch', async () => {
 *   return fetchToken(address);
 * }, { sendLog, label: 'Token fetched' });
 *
 * @example
 * // With timeout and abort signal:
 * await withTiming('wallet_funding', async (signal) => {
 *   return fundWallet(session, signal);
 * }, { timeoutMs: 15_000, sendLog, label: 'Wallet funded' });
 */
export const withTiming = async <T>(
  name: string,
  fn: (signal?: AbortSignal) => Promise<T>,
  options?: TimingOptions,
): Promise<T> => {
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

    // If a log callback and label are provided, emit a human-readable timing line.
    // Example: sendLog("Token fetched (420ms)")
    if (options?.sendLog && options.label) {
      options.sendLog(`${options.label} (${formatted})`);
    }
  }
};

/** Returns a promise that rejects after `ms` milliseconds. Used with `Promise.race` for deadline checks. */
export const rejectAfter = (ms: number): Promise<never> =>
  new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error('timeout')), ms));
