import { useQueryClient } from "@tanstack/react-query";
import { useParams, useSearch } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { queryKeys } from "../api/queryKeys";
import type { VerificationStatusResponse } from "../api/types";
import { ClaimVerification } from "../features/verification/components/ClaimVerification";
import { DrainerWarning } from "../features/verification/components/DrainerWarning";
import { JobStatusCard } from "../features/verification/components/JobStatusCard";
import { NoSocialsNotice } from "../features/verification/components/NoSocialsNotice";
import { ProcessingNotice } from "../features/verification/components/ProcessingNotice";
import { TokenCard } from "../features/verification/components/TokenCard";
import { TwitterClaims } from "../features/verification/components/TwitterClaims";
import { VerificationLogPanel } from "../features/verification/components/VerificationLogPanel";
import { useExtractAndEnqueue } from "../features/verification/hooks/useExtractAndEnqueue";
import { useJobStatus } from "../features/verification/hooks/useJobStatus";
import { useVerificationStatus } from "../features/verification/hooks/useVerificationStatus";

/**
 * Full verification lifecycle page for a single token.
 *
 * Mounted at `/dashboard/:address`. On load, checks the status endpoint:
 * - `not_found` → starts SSE extraction, streams logs, then polls job
 * - `processing` → shows notice that extraction is running elsewhere
 * - `queued` → shows token/claims + job progress card
 * - `completed` → shows full results with claim verdicts
 */
export const VerifyAddressPage: React.FC = () => {
  const { address } = useParams({ from: "/dashboard/$address" });
  const { force } = useSearch({ from: "/dashboard/$address" });

  const queryClient = useQueryClient();

  // Track whether we've already triggered SSE to avoid double-firing
  const hasTriggeredSse = useRef(false);

  // --- Hooks ---

  // 1. Poll the status endpoint to determine what to show
  const { data: statusData, isLoading: statusLoading } = useVerificationStatus(address);

  // 2. SSE extraction hook — triggered when status is not_found
  const {
    extractAndEnqueue,
    phase,
    loading: extractionLoading,
    result: sseResult,
    error: sseError,
    logs,
  } = useExtractAndEnqueue();

  // 3. Job polling — activated when we have a jobId (from SSE result or status endpoint)
  const jobId = sseResult?.jobId ?? statusData?.jobId ?? null;
  const { data: jobData } = useJobStatus(jobId);

  // --- Effects ---

  // Kick off SSE extraction when there's nothing cached, or when force re-verify is requested.
  // `not_found` = no data exists yet; `force` = user wants to re-run even if completed/queued.
  useEffect(() => {
    const shouldTrigger = statusData?.status === "not_found" || (force && statusData?.status !== undefined);
    if (shouldTrigger && !hasTriggeredSse.current) {
      hasTriggeredSse.current = true;
      extractAndEnqueue(address, force);
    }
  }, [statusData?.status, address, force, extractAndEnqueue]);

  // When SSE returns a jobId, the status query cache may still hold a stale
  // "completed" from the previous run (its polling stopped at "completed").
  // Overwrite it to "queued" so isCompleted flips to false and
  // refetchInterval restarts polling for the new run.
  useEffect(() => {
    if (!sseResult?.jobId) return;

    queryClient.setQueryData<VerificationStatusResponse>(queryKeys.verificationStatus(address), (old) => ({
      ...old,
      status: "queued",
      jobId: sseResult.jobId,
    }));
  }, [sseResult?.jobId, address, queryClient]);

  // --- Derived state ---

  // Merge data from status endpoint and SSE result (SSE takes priority when present)
  const tokenResult = sseResult?.tokenResult ?? statusData?.tokenResult;
  const domainCheckResult = sseResult?.domainCheckResult ?? statusData?.domainCheckResult ?? null;
  const twitterResult = sseResult?.twitterResult ?? statusData?.twitterResult ?? null;
  const verificationResult =
    statusData?.status === "completed"
      ? (statusData.verificationResult ?? null)
      : (sseResult?.verificationResult ?? null);

  // Overall page state flags
  const isProcessing = statusData?.status === "processing";
  const isExtracting = phase === "extracting";
  const isQueued = phase === "queued" || statusData?.status === "queued";
  const isCompleted = statusData?.status === "completed" || (phase === "completed" && verificationResult !== null);
  const isJobDone = jobData?.status === "completed" || jobData?.status === "failed";

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 px-6 pt-28 pb-24">
      {/* Loading state — waiting for first status check */}
      {statusLoading && !statusData && (
        <div className="flex items-center justify-center py-32">
          <span className="h-2 w-2 animate-pulse rounded-full bg-purple-400" />
          <span className="ml-3 text-sm text-white/45">Loading...</span>
        </div>
      )}

      {/* Processing notice — stages 1+2 are running in another tab/request.
          Hidden when this tab triggered SSE (hasTriggeredSse), since we already
          show the log panel for our own extraction. */}
      {isProcessing && !hasTriggeredSse.current && <ProcessingNotice />}

      {/* SSE error banner */}
      {sseError && (
        <div
          role="alert"
          aria-live="assertive"
          className="rounded-xl border border-purple-500/40 bg-purple-500/10 p-4 text-center text-sm text-purple-200"
        >
          {sseError}
        </div>
      )}

      {/* SSE log panel — visible during extraction */}
      {logs.length > 0 && <VerificationLogPanel logs={logs} loading={extractionLoading} phase={phase} />}

      {/* Token metadata card */}
      {tokenResult && <TokenCard token={tokenResult} domainCheck={domainCheckResult} />}

      {/* Twitter claims */}
      {twitterResult && <TwitterClaims twitter={twitterResult} />}

      {/* No socials notice */}
      {tokenResult && !twitterResult && !isExtracting && !isProcessing && (
        <NoSocialsNotice hasTwitter={Boolean(tokenResult.twitter)} hasTelegram={Boolean(tokenResult.telegram)} />
      )}

      {/* Job status card — shown while stage 3 is queued/active */}
      {isQueued && !isCompleted && jobId && <JobStatusCard jobId={jobId} job={jobData ?? null} />}

      {/* Drainer warning — rendered above claim results */}
      {verificationResult?.isDrainer && verificationResult.drainReport && (
        <DrainerWarning drainReport={verificationResult.drainReport} />
      )}

      {/* Claim verification verdicts — shown when stage 3 completes */}
      {(isCompleted || isJobDone) && verificationResult && <ClaimVerification verification={verificationResult} />}
    </div>
  );
};
