import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';

import { VerificationService } from '../../services/verification.service';
import { formatDurationMs } from '../../utils/format';
import { VERIFICATION_QUEUE } from './queue.module';
import { VerificationJobData, VerificationJobProgress } from './queue.types';

/**
 * BullMQ worker that processes browser verification jobs.
 *
 * Runs in the same NestJS process (not a separate worker). Picks up jobs
 * from the `verification` queue, calls the browser agent via
 * {@link VerificationService.verify}, and persists results on completion.
 *
 * Progress is reported via `job.updateProgress()` so the frontend can
 * poll for per-claim completion status.
 */
@Processor(VERIFICATION_QUEUE, {
  concurrency: Number.parseInt(process.env.VERIFY_WORKER_CONCURRENCY ?? '3', 10) || 3,
})
export class VerificationProcessor extends WorkerHost {
  private readonly logger = new Logger(VerificationProcessor.name);

  constructor(private readonly verificationService: VerificationService) {
    super();
  }

  /**
   * Main job handler — called by BullMQ when a job is picked up.
   * Runs the browser agent against the token's website and saves results.
   */
  async process(job: Job<VerificationJobData>): Promise<void> {
    const { verificationId, tokenAddress, websiteUrl, claims } = job.data;
    this.logger.log(`Processing job ${job.id} for ${tokenAddress} (${claims.length} claims)`);

    // Progress callback — the browser agent calls this each time a claim
    // finishes (success or failure). We forward it to BullMQ's updateProgress
    // so the frontend can poll for "2/5 claims verified".
    const onProgress = (completed: number, total: number): void => {
      void job.updateProgress({ completedClaims: completed, totalClaims: total } satisfies VerificationJobProgress);
    };

    const result = await this.verificationService.verify(websiteUrl, claims, tokenAddress, onProgress);

    // Persist browser agent results (metadata + per-claim verdicts)
    await this.verificationService.saveResults(verificationId, tokenAddress, result);

    // Final progress update marking all claims as done
    await job.updateProgress({
      completedClaims: claims.length,
      totalClaims: claims.length,
    } satisfies VerificationJobProgress);

    this.logger.log(
      `Completed job ${job.id} for ${tokenAddress}: ` +
        `${result.verdicts.length} verdicts in ${formatDurationMs(result.metadata.totalTimeMs)}`,
    );
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<VerificationJobData>, error: Error): void {
    this.logger.error(`Job ${job.id} failed for ${job.data.tokenAddress}: ${error.message}`, error.stack);
  }
}
