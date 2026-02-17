// ============================================
// pool.ts — Concurrent claim execution pool
// ============================================
// Runs N async tasks (claim pipelines) concurrently with configurable
// concurrency limits and staggered start times.
//
// This is NOT a worker thread pool — JavaScript is single-threaded.
// It's a simple semaphore pattern that controls how many async functions
// are running at the same time (i.e., have outstanding I/O operations).
//
// Key features:
//   - Configurable max concurrency (e.g., 3 = run all 3 claims at once)
//   - Staggered launches (e.g., 200ms between starts to avoid bot detection)
//   - Fault-tolerant: one task's failure doesn't kill others
//   - Results returned in original order (preserves claim indexing)

import { CLAIM_STAGGER_MS } from './config';

// ============================================
// PoolOptions — Controls pool behavior
// ============================================
export interface PoolOptions {
  // Maximum number of tasks running concurrently.
  // Default: tasks.length (run all at once).
  concurrency?: number;
  // Delay (ms) between launching consecutive tasks.
  // Prevents simultaneous page loads that could trigger bot detection.
  // Default: CLAIM_STAGGER_MS from config.
  staggerMs?: number;
}

// ============================================
// PoolResult — Result wrapper that captures errors without failing the pool
// ============================================
// Each task either succeeds with a value or fails with an error.
// The pool never throws — the caller checks each result.
export type PoolResult<T> = { ok: true; value: T } | { ok: false; error: unknown };

// ============================================
// runClaimPool() — Execute tasks concurrently with limits
// ============================================
// Takes an array of async task functions and runs them with the specified
// concurrency. Returns results in the same order as the input tasks.
//
// Example:
//   const results = await runClaimPool([
//     () => verifyClaim1(),
//     () => verifyClaim2(),
//     () => verifyClaim3(),
//   ], { concurrency: 3, staggerMs: 200 });
//
// With staggerMs=200 and concurrency=3:
//   t=0ms:   launch task 0
//   t=200ms: launch task 1
//   t=400ms: launch task 2
//   (all 3 now running in parallel)
//   When any finishes: if more tasks queued, launch next after stagger delay
export async function runClaimPool<T>(tasks: Array<() => Promise<T>>, options?: PoolOptions): Promise<PoolResult<T>[]> {
  const concurrency = options?.concurrency ?? tasks.length;
  const staggerMs = options?.staggerMs ?? CLAIM_STAGGER_MS;

  // Pre-allocate results array to maintain original order
  const results: PoolResult<T>[] = new Array(tasks.length);

  // Track how many tasks are currently running
  let running = 0;
  // Index of the next task to launch
  let nextIndex = 0;

  return new Promise<PoolResult<T>[]>((resolve) => {
    // ---- launchNext() — Try to start the next queued task ----
    // Called when: (a) the pool starts, (b) a task finishes and frees a slot
    const launchNext = (): void => {
      // All tasks launched and all finished — we're done
      if (nextIndex >= tasks.length && running === 0) {
        resolve(results);
        return;
      }

      // Launch tasks up to the concurrency limit
      while (nextIndex < tasks.length && running < concurrency) {
        const taskIndex = nextIndex;
        nextIndex++;
        running++;

        // Stagger the actual execution — delay by (taskIndex * staggerMs).
        // The first task (index 0) starts immediately, the second after staggerMs, etc.
        // This only applies to the initial batch — subsequent tasks start as soon as
        // a slot frees up (no stagger for "refill" launches, only the initial wave).
        const delay = taskIndex < concurrency ? taskIndex * staggerMs : 0;

        // Use setTimeout to apply the stagger delay, then run the task
        setTimeout(() => {
          const runTask = async (): Promise<void> => {
            try {
              const value = await tasks[taskIndex]();
              // Task succeeded — store the result
              results[taskIndex] = { ok: true, value };
            } catch (error: unknown) {
              // Task failed — store the error (don't crash the pool)
              results[taskIndex] = { ok: false, error };
            } finally {
              // Slot freed — try to launch the next queued task
              running--;
              launchNext();
            }
          };
          void runTask();
        }, delay);
      }
    };

    // Kick off the initial batch
    launchNext();
  });
}
