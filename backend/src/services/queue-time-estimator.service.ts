import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Queue } from 'bullmq';

import { VERIFICATION_QUEUE } from '../infrastructure/queue/queue.module';
import { QueueJobSummary, VerificationJobData } from '../infrastructure/queue/queue.types';

/** Default estimate per claim when no historical data is available (60 seconds). */
const DEFAULT_MS_PER_CLAIM = 60_000;

/** How many recent completed jobs to sample for the rolling average. */
const SAMPLE_SIZE = 20;

/** How often to refresh the rolling average from completed jobs (60 seconds). */
const REFRESH_INTERVAL_MS = 60_000;

/**
 * Estimates verification wait times based on a rolling average of
 * milliseconds-per-claim from recently completed BullMQ jobs.
 *
 * Refreshes the average on startup and every 60 seconds. Falls back
 * to {@link DEFAULT_MS_PER_CLAIM} (60s/claim) when no data is available.
 */
@Injectable()
export class QueueTimeEstimatorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QueueTimeEstimatorService.name);
  private msPerClaim = DEFAULT_MS_PER_CLAIM;
  private refreshTimer: ReturnType<typeof setInterval> | null = null;

  constructor(@InjectQueue(VERIFICATION_QUEUE) private readonly queue: Queue<VerificationJobData>) {}

  async onModuleInit(): Promise<void> {
    await this.refreshEstimate();
    // Refresh every 60s in the background
    this.refreshTimer = setInterval(() => void this.refreshEstimate(), REFRESH_INTERVAL_MS);
  }

  /** Clear the refresh timer on shutdown so stale intervals don't fire after hot-reload. */
  onModuleDestroy(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  /**
   * Estimates remaining time for an active job based on how many claims
   * are left to verify.
   */
  estimateRemainingForActiveJob(totalClaims: number, completedClaims: number): number {
    const remaining = Math.max(0, totalClaims - completedClaims);
    return remaining * this.msPerClaim;
  }

  /**
   * Estimates total wait time for a job at a given queue position,
   * including its own processing time.
   *
   * @param position - 1-based position in the waiting queue
   * @param claimCount - Number of claims in this job
   */
  estimateWaitByPosition(position: number, claimCount: number): number {
    // Jobs ahead of this one (rough: assume average claim count from recent data)
    const jobsAhead = Math.max(0, position - 1);
    const avgClaimsPerJob = 3; // reasonable default for Solana tokens
    const waitForOthers = jobsAhead * avgClaimsPerJob * this.msPerClaim;
    const ownProcessing = claimCount * this.msPerClaim;
    return waitForOthers + ownProcessing;
  }

  /**
   * Estimates total wait time for a hypothetical new job added now,
   * considering all active and waiting jobs ahead of it.
   *
   * @param activeJobs - Currently processing jobs
   * @param waitingJobs - Waiting jobs (may be capped to a subset)
   * @param totalWaitingCount - True total of waiting jobs (from `queue.getWaitingCount()`)
   */
  estimateWaitForNewJob(
    activeJobs: QueueJobSummary[],
    waitingJobs: QueueJobSummary[],
    totalWaitingCount?: number,
  ): number {
    let totalMs = 0;

    // Time remaining for active jobs
    for (const job of activeJobs) {
      const completed = job.progress?.completedClaims ?? 0;
      totalMs += this.estimateRemainingForActiveJob(job.claimCount, completed);
    }

    // Full processing time for the fetched waiting jobs
    for (const job of waitingJobs) {
      totalMs += job.claimCount * this.msPerClaim;
    }

    // Approximate the remaining waiting jobs beyond the fetched subset.
    // Uses the average claims per job from the fetched subset, or falls
    // back to the default (3 claims/job) if the subset is empty.
    const remainingCount = (totalWaitingCount ?? waitingJobs.length) - waitingJobs.length;
    if (remainingCount > 0) {
      const avgClaims =
        waitingJobs.length > 0 ? waitingJobs.reduce((sum, j) => sum + j.claimCount, 0) / waitingJobs.length : 3;
      totalMs += remainingCount * avgClaims * this.msPerClaim;
    }

    return totalMs;
  }

  /**
   * Scans recently completed BullMQ jobs and recomputes the
   * weighted rolling average of ms-per-claim.
   */
  private async refreshEstimate(): Promise<void> {
    try {
      const completedJobs = await this.queue.getJobs(['completed'], 0, SAMPLE_SIZE - 1);

      if (completedJobs.length === 0) {
        this.logger.debug('No completed jobs — using default estimate');
        return;
      }

      // Compute ms-per-claim for each job, weighted so recent jobs matter more.
      // Weight = index + 1 (most recent job has highest weight).
      let totalWeightedMsPerClaim = 0;
      let totalWeight = 0;

      for (let i = 0; i < completedJobs.length; i++) {
        const job = completedJobs[i];
        const claimCount = job.data.claims.length;
        if (claimCount === 0 || !job.finishedOn || !job.processedOn) continue;

        const durationMs = job.finishedOn - job.processedOn;
        const msPerClaim = durationMs / claimCount;
        const weight = completedJobs.length - i; // most recent = highest weight

        totalWeightedMsPerClaim += msPerClaim * weight;
        totalWeight += weight;
      }

      if (totalWeight > 0) {
        this.msPerClaim = totalWeightedMsPerClaim / totalWeight;
        this.logger.debug(`Updated estimate: ${(this.msPerClaim / 1000).toFixed(1)}s per claim`);
      }
    } catch (error) {
      this.logger.warn('Failed to refresh time estimate', error);
    }
  }
}
