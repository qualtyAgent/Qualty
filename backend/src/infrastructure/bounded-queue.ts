/**
 * Bounded concurrency queue for async work.
 *
 * Executes up to `concurrency` tasks at once. Additional tasks are queued
 * (up to `maxSize`). When a running task completes, the next queued task
 * starts automatically.
 *
 * @example
 * const queue = new BoundedQueue(5, 200);
 * queue.add(() => processEvent(event)); // returns true if accepted, false if full
 * queue.clear();                        // drops all pending (not running) tasks
 */
export class BoundedQueue {
  private runningCount = 0;

  /** Tasks waiting for a concurrency slot to open. */
  private readonly pendingTasks: (() => Promise<void>)[] = [];

  /** Called when a pending task starts running (queue depth decreased). */
  onDrain: (() => void) | null = null;

  constructor(
    private readonly concurrency: number,
    private readonly maxSize: number,
  ) {}

  /** Number of tasks waiting to start. */
  get size(): number {
    return this.pendingTasks.length;
  }

  /** Number of tasks currently running. */
  get inFlightCount(): number {
    return this.runningCount;
  }

  /**
   * Adds a task to the queue. Starts immediately if under concurrency limit,
   * otherwise queued. Returns `false` if the queue is full (task dropped).
   */
  add(fn: () => Promise<void>): boolean {
    if (this.pendingTasks.length >= this.maxSize && this.runningCount >= this.concurrency) return false;

    if (this.runningCount < this.concurrency) {
      this.run(fn);
    } else {
      this.pendingTasks.push(fn);
    }

    return true;
  }

  /** Drops all pending (not yet started) tasks. */
  clear(): void {
    this.pendingTasks.length = 0;
  }

  private run(fn: () => Promise<void>): void {
    this.runningCount++;

    const onSettled = (): void => {
      this.runningCount--;
      if (this.pendingTasks.length > 0) {
        this.run(this.pendingTasks.shift()!);
        this.onDrain?.();
      }
    };

    void fn().then(onSettled, onSettled);
  }
}
