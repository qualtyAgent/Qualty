import { useMutation } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";

import { sprintToken } from "../../../api";
import type { SprintResult } from "../../../api/types/sprinter";
import type { VerificationPhase } from "../types";

/** Hook return type — ordered by lifecycle: action → status → output. */
interface UseSprinterLifecycleReturn {
  /** Triggers the sprinter scan via SSE. Pass `force: true` to bypass the cache. */
  runSprint: (address: string, force?: boolean) => void;
  /** Clears local lifecycle state (used on route/input changes). */
  reset: () => void;

  /** Current phase (idle → extracting → completed). Sprinter has no "queued" phase. */
  phase: VerificationPhase;

  /** Full sprint result (null until the scan finishes). */
  result: SprintResult | null;
  /** User-facing error message (null when no error). */
  error: string | null;
  /** Streaming log lines from the backend SSE endpoint. */
  logs: string[];
}

/** Extract a user-friendly error message from an unknown thrown value. */
const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error && error.message) return error.message;
  return "Sprint failed. Please try again.";
};

/**
 * Sprinter lifecycle hook — runs the quick website scan via SSE.
 *
 * Streams logs from the backend and resolves with a SprintResult
 * containing traffic-light verdicts for CA, Twitter, and Telegram.
 * No queuing — the entire scan runs inline within the SSE stream.
 */
export const useSprinterLifecycle = (): UseSprinterLifecycleReturn => {
  const [phase, setPhase] = useState<VerificationPhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SprintResult | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const activeRunId = useRef(0);

  // Helper to append a single log line
  const appendLog = (message: string): void => {
    setLogs((prev) => [...prev, message]);
  };

  // TanStack Query mutation wrapping the SSE sprint call
  const mutation = useMutation({
    mutationFn: ({ address, force }: { address: string; force: boolean; runId: number }) =>
      sprintToken(address, force, (message) => {
        appendLog(message);
      }),
    onSuccess: (data, variables) => {
      // Ignore stale completion from a previous run
      if (variables.runId !== activeRunId.current) return;
      setResult(data);
      setPhase("completed");
    },
    onError: (err, variables) => {
      // Ignore stale failure from a previous run
      if (variables.runId !== activeRunId.current) return;
      setError(getErrorMessage(err));
      setPhase("completed");
    },
  });

  const reset = useCallback((): void => {
    activeRunId.current += 1;
    setPhase("idle");
    setError(null);
    setResult(null);
    setLogs([]);
  }, []);

  /** Kick off the sprinter scan for the given address. */
  const runSprint = (address: string, force = false): void => {
    const trimmed = address.trim();
    if (!trimmed) return;

    const runId = activeRunId.current + 1;
    activeRunId.current = runId;

    // Reset all state for a fresh scan
    setPhase("extracting");
    setError(null);
    setResult(null);
    setLogs([]);

    mutation.mutate({ address: trimmed, force, runId });
  };

  return {
    runSprint,
    reset,
    phase,
    result,
    error,
    logs,
  };
};
