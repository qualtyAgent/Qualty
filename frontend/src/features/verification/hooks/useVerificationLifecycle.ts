import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef } from "react";

import { queryKeys } from "../../../api/queryKeys";
import type { VerificationStatusResponse } from "../../../api/types";
import { useVerificationStore } from "../store";
import type { VerificationPhase } from "../types";
import { useExtractAndEnqueue } from "./useExtractAndEnqueue";
import { useJobStatus } from "./useJobStatus";
import { useSprinterLifecycle } from "./useSprinterLifecycle";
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
  // Read the current scan mode from the store (set by VerificationForm's mode toggle)
  const mode = useVerificationStore((s) => s.mode);

  // Consume the force flag exactly once on first render. Stored in a ref so
  // React re-renders from the URL clearing don't re-trigger extraction.
  const forceConsumed = useRef<boolean | null>(null);
  if (forceConsumed.current === null) {
    forceConsumed.current = forceFromUrl === true;
  }

  // Track whether we've already triggered a scan to avoid double-firing
  const hasTriggeredSse = useRef(false);
  const hasTriggeredSprint = useRef(false);
  // ^ Both refs needed: one per mode, since switching modes shouldn't
  //   block the other mode's trigger from firing.

  // --- Data hooks ---

  // 1. Poll the status endpoint to determine what to show (full scan only)
  const { data: statusData, isLoading: statusLoading } = useVerificationStatus(address);

  // 2. SSE extraction hook — triggered when status is not_found or force (full scan)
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

  // 4. Sprinter lifecycle hook — runs independently of the full-scan hooks
  const {
    runSprint,
    reset: resetSprinter,
    phase: sprintPhase,
    result: sprintResult,
    error: sprintError,
    logs: sprintLogs,
  } = useSprinterLifecycle();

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
  // Note: reset() preserves `mode` so the user's scan mode choice sticks
  // across token changes.
  //
  // `forceFromUrl` is intentionally NOT in the deps array — the URL cleanup
  // effect changes it from true→false on the same address, and that cosmetic
  // change must not reset the pipeline or clear `forceConsumed`.
  // `forceConsumed` is initialized at the top of the hook on first render,
  // and re-set here on address change using the current `forceFromUrl` value.
  useEffect(() => {
    hasTriggeredSse.current = false;
    hasTriggeredSprint.current = false;
    forceConsumed.current = forceFromUrl === true;
    resetExtractionState();
    resetSprinter();
    reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- forceFromUrl excluded: URL cleanup must not reset pipeline
  }, [address, resetExtractionState, resetSprinter, reset]);

  // Auto-start scan when there's nothing cached (`not_found`) or when force
  // re-verify was requested via `?force=true`. Branches on the current mode:
  // - Full scan: runs extractAndEnqueue (stages 1+2 via SSE)
  // - Sprinter: runs runSprint (metadata + crawl via SSE)
  // Sprint results are never persisted to the verification status, so the
  // status endpoint always returns `not_found` for sprinter — same gate as
  // a fresh token in full-scan mode.
  useEffect(() => {
    if (statusData?.status === undefined) return;

    const force = forceConsumed.current ?? false;
    const shouldTrigger = statusData.status === "not_found" || force;
    if (!shouldTrigger) return;

    // Consume force — it's a one-shot signal. Without this, switching modes
    // would re-trigger because `extractAndEnqueue`/`runSprint` are unstable
    // refs that cause the effect to re-run on every render.
    forceConsumed.current = false;

    // Read mode at trigger time to avoid stale closures from mode toggles
    const currentMode = useVerificationStore.getState().mode;

    if (currentMode === "sprinter") {
      if (hasTriggeredSprint.current) return;
      hasTriggeredSprint.current = true;
      runSprint(address);
    } else {
      if (hasTriggeredSse.current) return;
      hasTriggeredSse.current = true;
      extractAndEnqueue(address, force);
    }
  }, [statusData?.status, address, extractAndEnqueue, runSprint]);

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

  // --- Derived state (depends on mode) ---

  // In sprinter mode, derive state from the sprinter hook instead of the full-scan hooks
  const isSprinterMode = mode === "sprinter";

  // Merge data from status endpoint and SSE result (SSE takes priority when present)
  const tokenResult = isSprinterMode
    ? sprintResult?.tokenResult
    : (sseResult?.tokenResult ?? statusData?.tokenResult);
  const domainCheckResult = isSprinterMode
    ? (sprintResult?.domainCheckResult ?? null)
    : (sseResult?.domainCheckResult ?? statusData?.domainCheckResult ?? null);
  const twitterResult = isSprinterMode ? null : (sseResult?.twitterResult ?? statusData?.twitterResult ?? null);
  const verificationResult = isSprinterMode
    ? null
    : statusData?.status === "completed"
      ? (statusData.verificationResult ?? null)
      : (sseResult?.verificationResult ?? null);

  // Effective phase and logs depend on mode
  const effectivePhase = isSprinterMode ? sprintPhase : phase;
  const effectiveError = isSprinterMode ? sprintError : sseError;
  const effectiveLogs = isSprinterMode ? sprintLogs : logs;

  // Overall page state flags
  const isProcessing = !isSprinterMode && statusData?.status === "processing";
  const isExtracting = effectivePhase === "extracting";
  const isJobFailed = !isSprinterMode && jobData?.status === "failed";

  // A failed job is no longer "queued" — stop showing the processing UI
  const isQueued = !isSprinterMode && (effectivePhase === "queued" || statusData?.status === "queued") && !isJobFailed;

  // Sprinter has no queued/job states — completed means we have a sprintResult
  const isCompleted = isSprinterMode
    ? sprintPhase === "completed" && sprintResult !== null
    : !isJobFailed && (statusData?.status === "completed" || (phase === "completed" && verificationResult !== null));

  const isJobDone = !isSprinterMode && (jobData?.status === "completed" || isJobFailed);

  const showRemoteProcessingNotice = !isSprinterMode && isProcessing && !hasTriggeredSse.current;

  // Derive the form phase — determines whether the verify button is
  // active ("idle"), disabled ("queued"), or shows "Already Verified" ("completed").
  let formPhase: VerificationPhase;
  if (isSprinterMode) {
    // Sprinter: simple idle → extracting → completed flow
    formPhase = sprintPhase === "extracting" ? "queued" : sprintPhase;
  } else if (isJobFailed) {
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

  /**
   * Navigate to a (possibly different) token's dashboard page, or
   * force-reverify/sprint the current one.
   *
   * Reads `mode` directly from the store via `getState()` at invocation
   * time to avoid stale closures — the closure-captured `isSprinterMode`
   * can lag one render behind after a mode toggle.
   */
  const handleVerify = (nextAddress: string, nextForce: boolean): void => {
    const trimmed = nextAddress.trim();
    if (!trimmed) return;

    // Read mode from store at call time — NOT from the closure
    const currentMode = useVerificationStore.getState().mode;

    // In sprinter mode, always run immediately — sprint results are never cached.
    if (currentMode === "sprinter") {
      if (trimmed === address) {
        // Same address → run sprint in-place
        resetSprinter();
        runSprint(trimmed);
        return;
      }
      // Different address → navigate with force=true so the auto-trigger
      // fires on the details page without needing a second Verify click.
      void navigate({
        to: "/dashboard/$address",
        params: { address: trimmed },
        search: { force: true },
      });
      return;
    }

    // Full-scan mode — same address: start extraction if not yet started,
    // or force re-verify if force is set.
    if (trimmed === address) {
      // Already completed and no force → nothing to do
      if (isCompleted && !nextForce) return;
      // Already extracting/queued → nothing to do
      if (hasTriggeredSse.current && !nextForce) return;

      // Start (or force-restart) extraction
      hasTriggeredSse.current = true;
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
      sprintResult: isSprinterMode ? sprintResult : null,

      statusLoading,
      statusData,
      phase: effectivePhase,
      sseError: effectiveError,
      logs: effectiveLogs,
      jobId: isSprinterMode ? null : jobId,
      jobData: isSprinterMode ? undefined : jobData,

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
