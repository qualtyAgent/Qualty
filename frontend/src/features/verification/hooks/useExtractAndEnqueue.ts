import { useMutation } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";

import { verifyToken } from "../../../api";
import type { VerificationPipelineResult } from "../../../api/types";
import type { VerificationPhase } from "../types";

/** Hook return type — ordered by lifecycle: action → status → output. */
interface UseExtractAndEnqueueReturn {
  /** Triggers stages 1+2 (SSE extraction) and enqueues stage 3. */
  extractAndEnqueue: (address: string, force: boolean) => void;
  /** Clears local SSE lifecycle state (used on route/input changes). */
  reset: () => void;

  /** Current pipeline phase (idle → extracting → queued/completed). */
  phase: VerificationPhase;
  /** Convenience boolean — `true` while SSE extraction is running. */
  loading: boolean;

  /** Unified result from the SSE pipeline (null until extraction finishes). */
  result: VerificationPipelineResult | null;
  /** User-facing error message (null when no error). */
  error: string | null;
  /** Streaming log lines from the backend SSE endpoint. */
  logs: string[];
}

/** Extract a user-friendly error message from an unknown thrown value. */
const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error && error.message) return error.message;
  return "Verification failed. Please try again.";
};

/**
 * Extraction + enqueue hook.
 *
 * Runs stages 1+2 via the SSE pipeline endpoint (streaming logs),
 * then the result includes a `jobId` if stage 3 was enqueued.
 * The calling page uses `jobId` to transition to job polling
 * via {@link useJobStatus}.
 *
 * Only manages SSE lifecycle — form input state lives inside
 * {@link TokenAddressForm}.
 */
export const useExtractAndEnqueue = (): UseExtractAndEnqueueReturn => {
  const [phase, setPhase] = useState<VerificationPhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VerificationPipelineResult | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const activeRunId = useRef(0);

  // Helper to append a single log line to the panel
  /* v8 ignore next -- @preserve */
  const appendLog = (message: string): void => setLogs((prev) => [...prev, message]);

  // TanStack Query mutation wrapping the SSE pipeline call.
  // verifyToken() streams logs via the onLog callback and resolves
  // with the final VerificationPipelineResult.
  const mutation = useMutation({
    /* v8 ignore start -- @preserve */
    mutationFn: ({ address, force }: { address: string; force: boolean; runId: number }) =>
      verifyToken(address, force, appendLog),
    /* v8 ignore stop -- @preserve */
    onSuccess: (data, variables) => {
      // Ignore stale completion from a previous address/run.
      if (variables.runId !== activeRunId.current) return;
      setResult(data);
      // If the pipeline returned a jobId, stage 3 is queued.
      // If it returned verificationResult, everything was fully cached.
      setPhase(data.jobId ? "queued" : "completed");
    },
    onError: (err, variables) => {
      // Ignore stale failure from a previous address/run.
      if (variables.runId !== activeRunId.current) return;
      setError(getErrorMessage(err));
      setPhase("completed");
    },
  });

  const reset = useCallback((): void => {
    // Bump run id so any in-flight stale completion is ignored.
    activeRunId.current += 1;
    setPhase("idle");
    setError(null);
    setResult(null);
    setLogs([]);
  }, []);

  /** Kick off extraction + enqueue with the given address and force flag. */
  const extractAndEnqueue = (address: string, force: boolean): void => {
    const trimmedAddress = address.trim();
    if (!trimmedAddress) return;

    const runId = activeRunId.current + 1;
    activeRunId.current = runId;

    // Reset all state for a fresh extraction
    setPhase("extracting");
    setError(null);
    setResult(null);
    setLogs([]);

    // Fire the mutation — onSuccess/onError handle the rest
    mutation.mutate({ address: trimmedAddress, force, runId });
  };

  return {
    extractAndEnqueue,
    reset,
    phase,
    loading: phase === "extracting",
    result,
    error,
    logs,
  };
};
