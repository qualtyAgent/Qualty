import { randomUUID } from 'node:crypto';

import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Job, Queue } from 'bullmq';

import { CONFIG } from '../config';
import { TokenService } from '../token/token.service';
import { extractDisplayHandle } from '../utils/twitter';
import {
  EnqueueResult,
  QueueJobSummary,
  QueueStatusResponse,
  VERIFICATION_QUEUE,
  VerificationJobData,
  VerificationJobProgress,
} from './queue.types';
import { QueueTimeEstimatorService } from './queue-time-estimator.service';

/** Max waiting jobs to include in the response (avoids large payloads + N DB lookups). */
const WAITING_JOBS_LIMIT = 20;

/** Number of recently completed jobs to include in the queue status response. */
const COMPLETED_JOBS_LIMIT = 20;

/** Default job options for verification jobs. */
const JOB_OPTIONS = {
  /** Configurable via VERIFY_JOB_ATTEMPTS. Default 3 to absorb stalled jobs from deploys. */
  attempts: CONFIG.queue.jobAttempts,
  backoff: { type: 'exponential' as const, delay: 5000 },
  // Keep completed/failed jobs in Valkey for 24h so the queue page shows recent history
  removeOnComplete: { age: 86400 },
  removeOnFail: { age: 86400 },
};

/**
 * Service layer wrapping the BullMQ verification queue.
 *
 * Handles enqueuing jobs (with deduplication by token address),
 * and building the queue status response for the REST endpoints.
 */
@Injectable()
export class QueueService {
  private readonly logger = new Logger(QueueService.name);

  constructor(
    @InjectQueue(VERIFICATION_QUEUE) private readonly queue: Queue<VerificationJobData>,
    private readonly tokenService: TokenService,
    private readonly timeEstimator: QueueTimeEstimatorService,
  ) {}

  /**
   * Enqueues a browser verification job.
   *
   * Uses the token address as a deduplication key — if a job for the same
   * address already exists in waiting/active state, returns the existing
   * job ID instead of creating a duplicate.
   */
  async enqueueVerification(data: VerificationJobData): Promise<EnqueueResult> {
    // Check for existing active/waiting job for this token.
    // If found, return its ID and signal that no new job was created —
    // the caller should skip creating a new verification row.
    const existingJobId = await this.findActiveJobForToken(data.tokenAddress);
    if (existingJobId) {
      this.logger.log(`Job already exists for ${data.tokenAddress}: ${existingJobId}`);
      return { jobId: existingJobId, created: false };
    }

    const job = await this.queue.add('verify', data, { ...JOB_OPTIONS, jobId: randomUUID() });
    this.logger.log(`Enqueued job ${job.id} for ${data.tokenAddress} (${data.claims.length} claims)`);
    return { jobId: job.id!, created: true };
  }

  /** Returns the queue status with capped waiting list + total count. */
  async getQueueStatus(): Promise<QueueStatusResponse> {
    // Fetch waiting jobs with a cap to avoid N DB lookups per toJobSummary.
    // getWaitingCount() is O(1) in Redis (LLEN) so we always have the true total.
    const [activeJobs, waitingJobs, completedJobs, waitingCount] = await Promise.all([
      this.queue.getJobs(['active']),
      this.queue.getJobs(['waiting'], 0, WAITING_JOBS_LIMIT - 1),
      this.queue.getJobs(['completed'], 0, COMPLETED_JOBS_LIMIT - 1),
      this.queue.getWaitingCount(),
    ]);

    const [active, waiting, completed] = await Promise.all([
      Promise.all(activeJobs.map((job) => this.toJobSummary(job, 'active'))),
      Promise.all(waitingJobs.map((job, index) => this.toJobSummary(job, 'waiting', index + 1))),
      Promise.all(completedJobs.map((job) => this.toJobSummary(job, 'completed'))),
    ]);

    const estimatedWaitMs = this.timeEstimator.estimateWaitForNewJob(active, waiting, waitingCount);

    return { active, waiting, waitingCount, completed, estimatedWaitMs };
  }

  /** Returns the status of a single job by its BullMQ job ID. */
  async getJobStatus(jobId: string): Promise<QueueJobSummary | null> {
    const job = await this.queue.getJob(jobId);
    if (!job) return null;

    const state = await job.getState();
    const status =
      state === 'completed' ? 'completed' : state === 'failed' ? 'failed' : state === 'active' ? 'active' : 'waiting';

    // For waiting jobs, compute queue position
    let queuePosition: number | undefined;
    if (status === 'waiting') {
      const waitingJobs = await this.queue.getJobs(['waiting']);
      const index = waitingJobs.findIndex((j) => j.id === jobId);
      queuePosition = index >= 0 ? index + 1 : undefined;
    }

    return this.toJobSummary(job, status, queuePosition);
  }

  /**
   * Looks for an existing active or waiting job for a token address.
   * Returns the job ID if found, null otherwise.
   */
  private async findActiveJobForToken(tokenAddress: string): Promise<string | null> {
    const jobs = await this.queue.getJobs(['active', 'waiting']);
    const existing = jobs.find((job) => job.data.tokenAddress === tokenAddress);
    return existing?.id ?? null;
  }

  /** Converts a BullMQ Job into a QueueJobSummary for the API response. */
  private async toJobSummary(
    job: Job<VerificationJobData>,
    status: QueueJobSummary['status'],
    queuePosition?: number,
  ): Promise<QueueJobSummary> {
    const { tokenAddress, claims } = job.data;
    const progress = (job.progress as VerificationJobProgress) || null;

    // Fetch token metadata for display (name, symbol, image)
    const token = await this.tokenService.findCached(tokenAddress);

    // Compute time estimate based on status.
    // For active jobs, always estimate — even before any claim finishes (0 completed).
    let estimatedTimeMs: number | undefined;
    if (status === 'active') {
      const completedClaims = progress?.completedClaims ?? 0;
      estimatedTimeMs = this.timeEstimator.estimateRemainingForActiveJob(claims.length, completedClaims);
    } else if (status === 'waiting' && queuePosition !== undefined) {
      estimatedTimeMs = this.timeEstimator.estimateWaitByPosition(queuePosition, claims.length);
    }

    return {
      jobId: job.id!,
      tokenAddress,
      tokenName: token?.name,
      tokenSymbol: token?.symbol,
      tokenImage: token?.image,
      twitterHandle: token?.twitter ? extractDisplayHandle(token.twitter) : undefined,
      status,
      progress,
      estimatedTimeMs,
      queuePosition,
      claimCount: claims.length,
      createdAt: job.timestamp,
      finishedAt: job.finishedOn ?? undefined,
    };
  }
}
