import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef } from "react";

import { queryKeys } from "../../../api/queryKeys";
import type { VerificationStatusResponse } from "../../../api/types";
import { useVerificationStore } from "../store";
import type { VerificationPhase } from "../types";
import { useExtractAndEnqueue } from "./useExtractAndEnqueue";
import { useJobStatus } from "./useJobStatus";
import { useVerificationStatus } from "./useVerificationStatus";

interface UseVerificationLifecycleParams {
  /** Solana token address from URL params. */
  address: string;
  /** One-shot force flag consumed from `?force=true` on the URL. */
  forceFromUrl: boolean;
}

/**
 * Orchestrates the full verification lifecycle for a single token address.
 *
 * Combines status polling, SSE extraction, and job polling into one hook.
 * Manages all side effects (URL cleanup, SSE triggering, cache patching)
 * and syncs all computed state into the Zustand verification store.
 *
 * Components read state from the store via selectors — this hook
 * returns nothing.
 */
export const useVerificationLifecycle = ({ address, forceFromUrl }: UseVerificationLifecycleParams): void => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Store actions — grabbed once, stable references (Zustand guarantees this)
  const sync = useVerificationStore((s) => s.sync);
  const reset = useVerificationStore((s) => s.reset);

  // Consume the force flag exactly once on first render. Stored in a ref so
  // React re-renders from the URL clearing don't re-trigger extraction.
  const forceConsumed = useRef<boolean | null>(null);
  if (forceConsumed.current === null) {
    forceConsumed.current = forceFromUrl === true;
  }

  // Track whether we've already triggered SSE to avoid double-firing
  const hasTriggeredSse = useRef(false);

  // --- Data hooks ---

  // 1. Poll the status endpoint to determine what to show
  const { data: statusData, isLoading: statusLoading } = useVerificationStatus(address);

  // 2. SSE extraction hook — triggered when status is not_found or force
  const {
    extractAndEnqueue,
    reset: resetExtractionState,
    phase,
    result: sseResult,
    error: sseError,
    logs,
  } = useExtractAndEnqueue();

  // 3. Job polling — activated when we have a jobId (from SSE result or status endpoint)
  const jobId = sseResult?.jobId ?? statusData?.jobId ?? null;
  const { data: jobData } = useJobStatus(jobId);

  // --- Effects ---

  // Clear ?force=true from the URL so a page refresh won't re-trigger extraction.
  // Runs once on mount — by the time the user could refresh, the URL is already clean.
  useEffect(() => {
    if (forceConsumed.current) {
      void navigate({ to: "/dashboard/$address", params: { address }, search: { force: false }, replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally run once on mount
  }, []);

  // Route/input change: reset the store to defaults and clear SSE state so old
  // reports/logs never bleed into the next token verification.
  // Also reset forceConsumed — without this, navigating away from a
  // force-reverify while it's processing would carry the stale `true` into the
  // next token's lifecycle and immediately re-verify it.
  useEffect(() => {
    hasTriggeredSse.current = false;
    forceConsumed.current = forceFromUrl === true;
    resetExtractionState();
    reset();
  }, [address, forceFromUrl, resetExtractionState, reset]);

  // Kick off SSE extraction when there's nothing cached, or when force re-verify is requested.
  // `not_found` = no data exists yet; `forceConsumed` = user navigated here with "Force Reverify" checked.
  useEffect(() => {
    const shouldTrigger =
      statusData?.status === "not_found" || (forceConsumed.current && statusData?.status !== undefined);
    if (shouldTrigger && !hasTriggeredSse.current) {
      hasTriggeredSse.current = true;
      extractAndEnqueue(address, forceConsumed.current ?? false);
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
  const isJobFailed = jobData?.status === "failed";

  // A failed job is no longer "queued" — stop showing the processing UI
  const isQueued = (phase === "queued" || statusData?.status === "queued") && !isJobFailed;

  // A job that just failed in this session takes priority — don't let the
  // status endpoint's cached old results override the failure state.
  const isCompleted =
    !isJobFailed && (statusData?.status === "completed" || (phase === "completed" && verificationResult !== null));

  const isJobDone = jobData?.status === "completed" || isJobFailed;

  const showRemoteProcessingNotice = isProcessing && !hasTriggeredSse.current;

  // Derive the form phase — determines whether the verify button is
  // active ("idle"), disabled ("queued"), or shows "Already Verified" ("completed").
  let formPhase: VerificationPhase;
  if (isJobFailed) {
    // Job failure resets to idle so the user can retry
    formPhase = "idle";
  } else if (isCompleted || isJobDone || Boolean(sseError)) {
    formPhase = "completed";
  } else if (isExtracting || isQueued || isProcessing) {
    formPhase = "queued";
  } else {
    formPhase = "idle";
  }

  // --- Actions ---

  /** Navigate to a (possibly different) token's dashboard page, or force-reverify the current one in-place. */
  const handleVerify = (nextAddress: string, nextForce: boolean): void => {
    const trimmed = nextAddress.trim();
    if (!trimmed) return;

    // Same token → handle in-place to avoid navigation edge cases where the
    // component doesn't re-mount so the ref-based force consumption won't re-fire.
    if (trimmed === address) {
      // Without force there's nothing to do — the page already shows results for this address.
      if (!nextForce) return;

      // Force re-verify: reset SSE state and kick off a fresh extraction directly.
      hasTriggeredSse.current = true;
      resetExtractionState();
      extractAndEnqueue(trimmed, true);
      return;
    }

    // Different token → navigate, passing force in the query string.
    void navigate({
      to: "/dashboard/$address",
      params: { address: trimmed },
      search: { force: nextForce },
    });
  };

  // --- Sync all computed state to the Zustand store ---
  // useLayoutEffect runs synchronously after DOM mutations but before paint,
  // so child components reading from the store see fresh data in the same
  // visual frame — no stale-data flash.
  useLayoutEffect(() => {
    sync({
      tokenResult,
      domainCheckResult,
      twitterResult,
      verificationResult,

      statusLoading,
      statusData,
      phase,
      sseError,
      logs,
      jobId,
      jobData,

      isProcessing,
      isExtracting,
      isQueued,
      isCompleted,
      isJobFailed,
      showRemoteProcessingNotice,
      formPhase,

      handleVerify,
    });
  });
};
