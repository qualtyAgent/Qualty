import { Injectable, Logger } from '@nestjs/common';

import { MonitorPersistenceService } from '../monitor-infrastructure';
import { MonitoredTokenStatus } from '../types/monitor-status';
import { VerificationPipelineService } from '../verification-pipeline/verification-pipeline.service';
import { MonitorPubSubService } from './monitor-pubsub.service';

/**
 * Handles monitor API operations that run in the API backend process.
 *
 * Lives in the `MonitorApiModule` — the lightweight monitor module imported
 * by the API backend (no PumpPortal, no runtimes).
 */
@Injectable()
export class MonitorApiService {
  private readonly logger = new Logger(MonitorApiService.name);

  constructor(
    private readonly monitorPersistenceService: MonitorPersistenceService,
    private readonly monitorPubSubService: MonitorPubSubService,
    private readonly verificationPipelineService: VerificationPipelineService,
  ) {}

  /**
   * Retries a token in `failed`, `trigger_failed`, or `service_error` status by re-running
   * the full verification pipeline in-process. `service_error` is included so an operator
   * can re-run a token whose previous attempt hit a transient upstream outage (e.g.
   * SocialData credit exhaustion) once the upstream is healthy again.
   * @returns `true` if the retry was accepted, `false` if the token is not in a retryable status.
   */
  async retryFailedToken(address: string): Promise<boolean> {
    const row = await this.monitorPersistenceService.findByAddress(address);
    const retryable =
      row &&
      (row.status === MonitoredTokenStatus.Failed ||
        row.status === MonitoredTokenStatus.TriggerFailed ||
        row.status === MonitoredTokenStatus.ServiceError);
    if (!retryable) return false;

    const updated = await this.monitorPersistenceService.updateStatus(address, MonitoredTokenStatus.InQueue);
    if (!updated) return false;

    await this.monitorPubSubService.publish({ type: 'status_change', address, status: 'in_queue' });

    void this.runRetryPipeline(address);
    return true;
  }

  /**
   * Re-runs stages 1+2 of the verification pipeline for a manually retried token.
   *
   * This method only handles the terminal outcomes that the synchronous pipeline
   * knows immediately:
   * - `skipped` — another run is already in progress, so leave status alone
   * - `service_error` — upstream outage, mark the token as `service_error`
   * - no claims extracted — mark the token as `no_claims`
   * - thrown error — mark the token as `failed`
   *
   * If claims are extracted successfully, stage 3 continues asynchronously via
   * BullMQ. In that case we return early and let `VerificationProcessor` own the
   * later status transitions (`verifying` -> `verification_complete` / `failed`).
   */
  private async runRetryPipeline(address: string): Promise<void> {
    try {
      const result = await this.verificationPipelineService.run(address, true);

      // Pipeline was skipped because another run is already in progress — don't touch status
      if (result.skipped) return;

      // Upstream outage — surface as service_error so the badge stays distinct from no_claims.
      if (result.status === 'service_error') {
        const updated = await this.monitorPersistenceService.updateStatus(address, MonitoredTokenStatus.ServiceError);
        if (updated) {
          await this.monitorPubSubService.publish({ type: 'status_change', address, status: 'service_error' });
          this.logger.warn(`Service issue during retry for ${address} — marked as service_error`);
        }
        return;
      }

      const hasClaims = result.twitterResult && result.twitterResult.claims.length > 0;
      if (hasClaims) return;

      const updated = await this.monitorPersistenceService.updateStatus(address, MonitoredTokenStatus.NoClaims);
      if (updated) {
        await this.monitorPubSubService.publish({ type: 'status_change', address, status: 'no_claims' });
        this.logger.log(`No claims extracted for ${address} on retry — marked as no_claims`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Retry pipeline failed for ${address}: ${message}`);

      try {
        const failUpdated = await this.monitorPersistenceService.updateStatus(address, MonitoredTokenStatus.Failed);
        if (failUpdated) {
          await this.monitorPubSubService.publish({ type: 'status_change', address, status: 'failed' });
        }
      } catch (statusError) {
        const statusMsg = statusError instanceof Error ? statusError.message : String(statusError);
        this.logger.error(`Failed to update status for ${address}: ${statusMsg}`);
      }
    }
  }
}
