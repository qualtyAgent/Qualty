// ============================================
// verifyRunQueue.ts — In-process queue + worker pool for verification runs
// ============================================
// Production target is Redis/BullMQ; this file provides the same queue/worker
// execution model in-process so controller code can run queued jobs today.

import { VerificationResult } from '../../../types/verification';

interface QueueItem {
  id: string;
  task: () => Promise<VerificationResult>;
  resolve: (result: VerificationResult) => void;
  reject: (err: unknown) => void;
}

export class VerifyRunQueue {
  private readonly queue: QueueItem[] = [];
  private running = 0;
  private readonly concurrency: number;

  constructor(concurrency = 1) {
    const normalized = Number.isFinite(concurrency) ? Math.floor(concurrency) : 1;
    this.concurrency = Math.max(1, normalized);
  }

  enqueue(id: string, task: () => Promise<VerificationResult>): Promise<VerificationResult> {
    return new Promise<VerificationResult>((resolve, reject) => {
      this.queue.push({ id, task, resolve, reject });
      this.pump();
    });
  }

  private pump(): void {
    while (this.running < this.concurrency && this.queue.length > 0) {
      const item = this.queue.shift();
      if (!item) return;
      this.running++;

      const runTask = async (): Promise<void> => {
        try {
          const result = await item.task();
          item.resolve(result);
        } catch (err) {
          item.reject(err);
        } finally {
          this.running--;
          this.pump();
        }
      };
      void runTask();
    }
  }

  pending(): number {
    return this.queue.length;
  }
}

const rawConcurrency = Number.parseInt(process.env.VERIFY_WORKER_CONCURRENCY || '', 10);
const DEFAULT_CONCURRENCY = Number.isFinite(rawConcurrency) && rawConcurrency > 0 ? rawConcurrency : 1;
export const verifyRunQueue = new VerifyRunQueue(DEFAULT_CONCURRENCY);
