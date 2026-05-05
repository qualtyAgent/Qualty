/** Status lifecycle for a monitored token. */
export enum MonitoredTokenStatus {
  /** Token passed the filter, being watched for trades. */
  Monitoring = 'monitoring',
  /** Token crossed the mcap threshold, queued for verification. */
  InQueue = 'in_queue',
  /** Browser agent verification is in progress. */
  Verifying = 'verifying',
  /** Verification completed — results available. */
  VerificationComplete = 'verification_complete',
  /** No claims could be extracted (community URL, empty account, LLM found nothing). */
  NoClaims = 'no_claims',
  /** Pipeline failed — claim extraction threw or all BullMQ retries exhausted. */
  Failed = 'failed',
  /** HTTP call to the pipeline endpoint failed after all retries. */
  TriggerFailed = 'trigger_failed',
  /**
   * An upstream service was unavailable (e.g. SocialData credit exhaustion).
   * Distinct from `Failed` because the failure is transient and the next retry
   * will likely succeed once credits are refilled.
   */
  ServiceError = 'service_error',
}
