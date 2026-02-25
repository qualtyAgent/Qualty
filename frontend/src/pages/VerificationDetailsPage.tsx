import { RotateCw } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useRef } from "react";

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
 * Mounted at `/verifications/:address`. On load, checks the status endpoint:
 * - `not_found` → starts SSE extraction, streams logs, then polls job
 * - `processing` → shows notice that extraction is running elsewhere
 * - `queued` → shows token/claims + job progress card
 * - `completed` → shows full results with claim verdicts
 */
export const VerificationDetailsPage: React.FC = () => {
  const { address } = useParams({ from: "/verifications/$address" });
  const navigate = useNavigate();

  // Read force flag from TanStack Router navigation state — set by the home page
  // when the "Force Reverify" checkbox is checked. Stored in history.state (not the URL),
  // so we consume it once into a ref and immediately clear it via replaceState to
  // prevent accidental re-triggers on page refresh.
  const routerState = useRouterState({ select: (s) => s.location.state as { force?: boolean } });
  const forceFromNav = useRef<boolean | null>(null);
  if (forceFromNav.current === null) {
    forceFromNav.current = routerState?.force === true;
  }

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

  // Clear the force flag from history.state so a page refresh won't re-trigger.
  // Runs once on mount — by the time the user could refresh, the state is already clean.
  useEffect(() => {
    if (forceFromNav.current) {
      void navigate({ replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally run once on mount
  }, []);

  // Kick off SSE extraction when there's nothing cached, or when force re-verify is requested.
  // `not_found` = no data exists yet; `forceFromNav` = user navigated here with "Force Reverify" checked.
  useEffect(() => {
    const shouldTrigger =
      statusData?.status === "not_found" || (forceFromNav.current && statusData?.status !== undefined);
    if (shouldTrigger && !hasTriggeredSse.current) {
      hasTriggeredSse.current = true;
      extractAndEnqueue(address, forceFromNav.current ?? false);
    }
  }, [statusData?.status, address, extractAndEnqueue]);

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

  // Re-verify: triggers a fresh stage 3 (browser verification) without
  // navigating away. Calls extractAndEnqueue directly with force=true
  // so the hook resets its state (logs, result, phase) for a clean run.
  const handleReverify = useCallback(() => {
    hasTriggeredSse.current = true;
    extractAndEnqueue(address, true);
  }, [address, extractAndEnqueue]);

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

      {/* Re-verify button — shown when results are complete and SSE extraction isn't running.
          phase stays at "queued" after SSE finishes (never resets to "idle"), so we
          only exclude "extracting" where a new SSE stream is actively in progress. */}
      {isCompleted && phase !== "extracting" && (
        <div className="flex justify-center pt-2">
          <button
            type="button"
            onClick={handleReverify}
            className="bg-brand/15 border-brand/30 text-brand hover:bg-brand/25 flex cursor-pointer items-center gap-2
              rounded-xl border px-6 py-3 text-sm font-medium transition-colors"
          >
            <RotateCw className="h-3 w-3" />
            Re-verify
          </button>
        </div>
      )}
    </div>
  );
};
