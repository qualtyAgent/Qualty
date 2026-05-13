import type {
  DomainCheckResult,
  QueueJobSummary,
  Token,
  TwitterAnalysis,
  VerificationPipelineResult,
  VerificationResult,
  VerificationStatusResponse,
} from "../../../api/types";
import type { VerificationPhase } from "../types";

interface DeriveLifecycleStateInput {
  statusData: VerificationStatusResponse | undefined;
  phase: VerificationPhase;
  sseResult: VerificationPipelineResult | null;
  jobData: QueueJobSummary | undefined;
}

export interface DerivedLifecycleState {
  tokenResult: Token | undefined;
  domainCheckResult: DomainCheckResult | null;
  twitterResult: TwitterAnalysis | null;
  verificationResult: VerificationResult | null;
  isProcessing: boolean;
  isExtracting: boolean;
  isQueued: boolean;
  isCompleted: boolean;
  isNoClaims: boolean;
  isServiceError: boolean;
  isJobFailed: boolean;
  showRemoteProcessingNotice: boolean;
}

/**
 * Pure derivation of all lifecycle display flags and merged data.
 *
 * Merges data from the status endpoint and SSE result (SSE takes
 * priority), then computes boolean flags the UI uses to decide
 * what to show.
 */
export const deriveLifecycleState = ({
  statusData,
  phase,
  sseResult,
  jobData,
}: DeriveLifecycleStateInput): DerivedLifecycleState => {
  // Merge data — SSE takes priority when present
  const tokenResult = sseResult?.tokenResult ?? statusData?.tokenResult;
  const domainCheckResult = sseResult?.domainCheckResult ?? statusData?.domainCheckResult ?? null;
  const twitterResult = sseResult?.twitterResult ?? statusData?.twitterResult ?? null;

  // For verificationResult, completed status uses the status endpoint's result
  // (which includes best-verdict enrichment), not the SSE result.
  const verificationResult =
    statusData?.status === "completed"
      ? (statusData.verificationResult ?? null)
      : (sseResult?.verificationResult ?? null);

  const isProcessing = statusData?.status === "processing";
  const isExtracting = phase === "extracting";
  // The SSE result is the only live signal today - the polling status
  // endpoint never returns service_error because the backend deliberately
  // doesn't persist the failure (lets the next request retry the upstream).
  // The `statusData` branch below is dead today but kept so this stays
  // forward-compatible with persistence if it lands later.
  const isServiceError = sseResult?.status === "service_error" || statusData?.status === "service_error";
  // Suppress the no-claims message when service_error is in play - the two
  // would otherwise both render and the service-error alert is the truth.
  const isNoClaims = !isServiceError && statusData?.status === "no_claims";
  const isJobFailed = jobData?.status === "failed";

  // A failed job is no longer "queued", and a completed status means the job
  // finished — stop showing the processing UI in both cases.
  const statusDone = statusData?.status === "completed";
  const isQueued = !statusDone && (phase === "queued" || statusData?.status === "queued") && !isJobFailed;

  const isCompleted =
    !isJobFailed && (statusData?.status === "completed" || (phase === "completed" && verificationResult !== null));

  // Show the "extraction in progress" banner when the status endpoint reports
  // "processing" but this page isn't actively running SSE extraction itself.
  const showRemoteProcessingNotice = isProcessing && !isExtracting;

  return {
    tokenResult,
    domainCheckResult,
    twitterResult,
    verificationResult,
    isProcessing,
    isExtracting,
    isNoClaims,
    isServiceError,
    isQueued,
    isCompleted,
    isJobFailed,
    showRemoteProcessingNotice,
  };
};
