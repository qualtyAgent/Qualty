import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

import { queryKeys } from "../../../api/queryKeys";
import type { VerificationStatusResponse } from "../../../api/types";
import { useVerificationStore } from "../store";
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
 * Components read state from the store via selectors. The only return
 * value is `handleVerify` — returned directly to avoid syncing a
 * function through the store (new references would cause re-render loops).
 */
export const useVerificationLifecycle = ({
  address,
  forceFromUrl,
}: UseVerificationLifecycleParams): { handleVerify: (address: string, force: boolean) => void } => {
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

  // Tracks the address we've already triggered SSE extraction for. Using the
  // address instead of a boolean prevents React Strict Mode from double-firing
  // (Strict Mode re-runs effects, but the ref value persists across re-runs).
  const triggeredSseAddress = useRef<string | null>(null);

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

  // Route/address change: reset the store to defaults and clear SSE state so
  // old reports/logs never bleed into the next token verification.
  // Skips on first mount (nothing to reset) and Strict Mode remounts (same address).
  //
  // `forceFromUrl` is intentionally NOT in the deps array — the URL cleanup
  // effect changes it from true→false on the same address, and that cosmetic
  // change must not reset the pipeline or clear `forceConsumed`.
  useEffect(() => {
    if (triggeredSseAddress.current === null) return;
    if (triggeredSseAddress.current === address) return;

    forceConsumed.current = forceFromUrl === true;
    resetExtractionState();
    reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- no forceFromUrl: URL cleanup must not reset pipeline
  }, [address, resetExtractionState, reset]);

  // Auto-start extraction when there's nothing cached (`not_found`) or when force
  // re-verify was requested via `?force=true`.
  useEffect(() => {
    if (statusData?.status === undefined) return;

    const force = forceConsumed.current ?? false;
    const shouldTrigger = statusData.status === "not_found" || force;
    if (!shouldTrigger) return;

    // Consume force — it's a one-shot signal
    forceConsumed.current = false;

    if (triggeredSseAddress.current === address) return;
    triggeredSseAddress.current = address;
    extractAndEnqueue(address, force);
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

  // When SSE completes but the result has no jobId and no verificationResult,
  // the pipeline was a no-op (e.g. another request was already running).
  // Invalidate the status query so it re-fetches — the Valkey key will make
  // it return "processing", which starts polling until the real pipeline finishes.
  useEffect(() => {
    if (phase !== "completed") return;
    if (sseResult?.jobId || sseResult?.verificationResult) return;

    void queryClient.invalidateQueries({ queryKey: queryKeys.verificationStatus(address) });
  }, [phase, sseResult, address, queryClient]);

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

  // A failed job is no longer "queued", and a completed status means the job
  // finished — stop showing the processing UI in both cases. The SSE `phase`
  // stays "queued" after returning a jobId (it never transitions to "completed"
  // on its own), so we rely on statusData to detect when the job is done.
  const statusDone = statusData?.status === "completed";
  const isQueued = !statusDone && (phase === "queued" || statusData?.status === "queued") && !isJobFailed;

  const isCompleted =
    !isJobFailed && (statusData?.status === "completed" || (phase === "completed" && verificationResult !== null));

  // Show the "extraction in progress" banner when the status endpoint reports
  // "processing" but this page isn't actively running SSE extraction itself.
  // Covers both cases: another tab started it, or this page's SSE was rejected
  // by the backend's Valkey duplicate guard.
  const showRemoteProcessingNotice = isProcessing && !isExtracting;

  // --- Actions ---

  /**
   * Navigate to a (possibly different) token's dashboard page, or
   * force-reverify the current one.
   */
  const handleVerify = useCallback(
    (nextAddress: string, nextForce: boolean): void => {
      const trimmed = nextAddress.trim();
      if (!trimmed) return;

      // Same address: start extraction if not yet started,
      // or force re-verify if force is set.
      if (trimmed === address) {
        // Already completed and no force → nothing to do
        if (isCompleted && !nextForce) return;
        // Already extracting/queued → nothing to do
        if (triggeredSseAddress.current === trimmed && !nextForce) return;

        // Start (or force-restart) extraction
        triggeredSseAddress.current = trimmed;
        resetExtractionState();
        extractAndEnqueue(trimmed, nextForce);
        return;
      }

      // Different token → navigate, passing force in the query string.
      void navigate({
        to: "/dashboard/$address",
        params: { address: trimmed },
        search: { force: nextForce },
      });
    },
    [address, isCompleted, resetExtractionState, extractAndEnqueue, navigate],
  );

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
    });
  });

  return { handleVerify };
};
