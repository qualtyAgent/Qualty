import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';

import { CONFIG } from '../config';
import { DiscordWebhookService } from '../discord';
import { MetricsRecorder } from '../infrastructure/metrics/metrics';
import { ValkeyService } from '../infrastructure/valkey/valkey.service';
import { MonitorPersistenceService } from '../monitor-infrastructure';
import { VERIFICATION_QUEUE, VerificationJobData, VerificationJobProgress } from '../queue/queue.types';
import { SprinterService } from '../sprinter/sprinter.service';
import { MONITOR_BROADCAST_CHANNEL } from '../types/monitor';
import { MonitoredTokenStatus } from '../types/monitor-status';
import { formatDurationMs } from '../utils/format';
import { VerificationService } from './verification.service';

/**
 * BullMQ worker that processes browser verification jobs.
 *
 * Runs in the same NestJS process (not a separate worker). Picks up jobs
 * from the `verification` queue, calls the browser agent via
 * {@link VerificationService.verify}, and persists results on completion.
 *
 * Also updates `monitor_token_status` for tokens that came from the monitor —
 * sets status to `verifying` when the job starts and `verification_complete`
 * when results are saved.
 */
@Processor(VERIFICATION_QUEUE, {
  concurrency: CONFIG.queue.workerConcurrency,
})
export class VerificationProcessor extends WorkerHost {
  private readonly logger = new Logger(VerificationProcessor.name);

  constructor(
    private readonly verificationService: VerificationService,
    private readonly monitorPersistenceService: MonitorPersistenceService,
    private readonly valkey: ValkeyService,
    private readonly discordWebhook: DiscordWebhookService,
    private readonly sprinterService: SprinterService,
  ) {
    super();
  }

  /**
   * Main job handler — called by BullMQ when a job is picked up.
   * Runs the browser agent against the token's website and saves results.
   */
  async process(job: Job<VerificationJobData>): Promise<void> {
    const { verificationId, tokenAddress, websiteUrl, claims } = job.data;
    this.logger.log(`Processing job ${job.id} for ${tokenAddress} (${claims.length} claims)`);

    // Update monitor status if this token came from the monitor
    await this.updateMonitorStatus(tokenAddress, MonitoredTokenStatus.Verifying);

    // Progress callback — the browser agent calls this each time a claim
    // finishes (success or failure). We forward it to BullMQ's updateProgress
    // so the frontend can poll for "2/5 claims verified".
    const onProgress = (completed: number, total: number): void => {
      void job.updateProgress({ completedClaims: completed, totalClaims: total } satisfies VerificationJobProgress);
    };

    const result = await this.verificationService.verify(websiteUrl, claims, tokenAddress, onProgress, job.id!);

    // Persist browser agent results (metadata + per-claim verdicts)
    await this.verificationService.saveResults(verificationId, tokenAddress, result);

    // Update monitor status to complete
    await this.updateMonitorStatus(tokenAddress, MonitoredTokenStatus.VerificationComplete);

    // Discord notification — only for monitor-originated jobs (best-effort).
    // Pull the cached Sprinter result (kicked off in parallel when the pipeline
    // started) so the embed can show a 2-line "Has CA / Correct X found" summary.
    //
    // Best-effort contract: browser verification is expected to take longer than
    // the website crawl (minutes vs. seconds), so by the time we get here the
    // Sprinter row is almost always persisted. In the rare inversion where the
    // crawl is still running, findCached returns null and the embed goes out
    // without the summary rather than blocking a worker slot waiting for it.
    if (job.data.notifyDiscord) {
      const sprint = await this.sprinterService.findCached(tokenAddress).catch(() => null);
      void this.discordWebhook.sendVerificationNotification(tokenAddress, result, sprint);
    }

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
    const progress = job.progress as VerificationJobProgress | undefined;
    // BullMQ moves a job to terminal-failed via two paths: exhausted normal
    // retries (attemptsMade hits attempts), and exhausted stalled-recovery
    // (`stalled more than allowable limit`). The latter doesn't bump
    // attemptsMade, so testing against attempts alone misses it — and the
    // monitor row stays stuck at `verifying` indefinitely. Treat both as
    // terminal so markFailed + updateMonitorStatus run for either path.
    const isStalledTerminal = error.message.includes('stalled more than allowable limit');
    const isFinalAttempt = isStalledTerminal || job.attemptsMade >= (job.opts.attempts ?? 1);

    // Track every failure in Prometheus (final=true means BullMQ won't retry)
    MetricsRecorder.getInstance().incJobFailure(isFinalAttempt);

    // On final failure, mark the verification row in Postgres so the pipeline
    // knows this run is dead and creates a fresh one on the next scan.
    if (isFinalAttempt) {
      this.verificationService.markFailed(job.data.verificationId).catch((markErr) => {
        this.logger.error(`Failed to mark verification ${job.data.verificationId} as failed: ${markErr.message}`);
      });

      void this.updateMonitorStatus(job.data.tokenAddress, MonitoredTokenStatus.Failed);
    }

    // Log everything BullMQ knows about the failure in one structured block
    // so a single grep for the job ID or token address gives the full picture.
    this.logger.error(
      `Job ${job.id} failed for ${job.data.tokenAddress}: ${error.message}\n` +
        JSON.stringify(
          {
            jobId: job.id,
            tokenAddress: job.data.tokenAddress,
            verificationId: job.data.verificationId,
            websiteUrl: job.data.websiteUrl,
            claimCount: job.data.claims.length,
            attempt: `${job.attemptsMade}/${job.opts.attempts ?? '?'}`,
            isFinalAttempt,
            progressAtFailure: progress ? `${progress.completedClaims}/${progress.totalClaims} claims` : 'none',
            createdAt: new Date(job.timestamp).toISOString(),
            processedAt: job.processedOn ? new Date(job.processedOn).toISOString() : null,
            failedAt: job.finishedOn ? new Date(job.finishedOn).toISOString() : null,
            error: error.message,
          },
          null,
          2,
        ),
      error.stack,
    );
  }

  /**
   * Updates monitored_tokens status if a row exists for this address.
   * No-op for tokens that weren't detected by the monitor (manual scans) —
   * UPDATE with no matching row affects 0 rows silently.
   *
   * Must live in the processor (not TradeWatcherRuntime) because stage 3
   * runs asynchronously via BullMQ — only the processor knows when the
   * job actually starts and completes.
   */
  private async updateMonitorStatus(address: string, status: MonitoredTokenStatus): Promise<void> {
    try {
      const updated = await this.monitorPersistenceService.updateStatus(address, status);
      if (updated) {
        await this.valkey.publish(MONITOR_BROADCAST_CHANNEL, { type: 'status_change', address, status });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Failed to update monitor status for ${address}: ${message}`);
    }
  }
}
