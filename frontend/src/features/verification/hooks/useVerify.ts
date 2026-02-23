import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { verifyToken } from "../../../api";
import type { VerificationPipelineResult } from "../../../api/types";
import type { VerificationPhase } from "../types";

/** Hook return type — ordered by lifecycle: action → status → output. */
interface UseVerifyReturn {
  /** Triggers the verification pipeline for the given address. */
  verify: (address: string, force: boolean) => void;

  /** Current pipeline phase (idle, verifying, done). */
  phase: VerificationPhase;
  /** Convenience boolean — `true` while the pipeline is running. */
  loading: boolean;

  /** Unified result from all pipeline stages (null until done). */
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
 * Verification pipeline hook.
 *
 * Wraps the unified verification SSE endpoint in a TanStack Query mutation.
 * The backend handles all stages (metadata → claims → verification) in one
 * request, streaming SSE logs along the way.
 *
 * Only manages pipeline lifecycle — form input state lives inside
 * {@link VerificationForm}, keeping concerns separated.
 */
export const useVerify = (): UseVerifyReturn => {
  const [phase, setPhase] = useState<VerificationPhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VerificationPipelineResult | null>(null);
  const [logs, setLogs] = useState<string[]>([]);

  // Helper to append a single log line to the panel
  const appendLog = (message: string): void => {
    setLogs((prev) => [...prev, message]);
  };

  // TanStack Query mutation wrapping the SSE pipeline call.
  // verifyToken() streams logs via the onLog callback and resolves
  // with the final VerificationPipelineResult.
  const mutation = useMutation({
    mutationFn: ({ address, force }: { address: string; force: boolean }) =>
      verifyToken(address, force, (message) => {
        appendLog(message);
      }),
    onSuccess: (data) => {
      setResult(data);
      setPhase("done");
    },
    onError: (err) => {
      setError(getErrorMessage(err));
      setPhase("done");
    },
  });

  /** Kick off the pipeline with the given address and force flag. */
  const verify = (address: string, force: boolean): void => {
    const trimmedAddress = address.trim();
    if (!trimmedAddress) return;

    // Reset all state for a fresh verification
    setPhase("verifying");
    setError(null);
    setResult(null);
    setLogs([]);

    // Fire the mutation — onSuccess/onError handle the rest
    mutation.mutate({ address: trimmedAddress, force });
  };

  return {
    verify,
    phase,
    loading: phase === "verifying",
    result,
    error,
    logs,
  };
};
