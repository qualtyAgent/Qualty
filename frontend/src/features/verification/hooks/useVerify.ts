// ============================================
// useVerify.ts — Verification pipeline hook
// ============================================
// Wraps the single verification pipeline SSE endpoint in a TanStack Query
// mutation. The backend handles all stages (metadata → claims → verification)
// in one request, streaming SSE logs along the way.
//
// This hook only manages pipeline lifecycle — form input state (address,
// forceRescan) lives inside VerificationForm, keeping concerns separated.
//
// Phases reflect the pipeline state:
//   idle      → nothing running
//   verifying → SSE stream in progress (backend is running the pipeline)
//   done      → stream finished (or errored)

import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { verifyToken } from "../../../api";
import type { VerificationPipelineResult } from "../../../api/types";

// ============================================
// Phase type — tracks where we are in the pipeline
// ============================================
// idle      → nothing running
// verifying → SSE stream in progress
// done      → stream finished (success or error)
export type VerificationPhase = "idle" | "verifying" | "done";

// ============================================
// Hook return type — ordered by lifecycle: action → status → output
// ============================================
interface UseVerifyReturn {
  // Action — triggers the verification pipeline
  verify: (address: string, force: boolean) => void;

  // Status — where the pipeline is right now
  phase: VerificationPhase;
  loading: boolean;

  // Output — what the pipeline produced
  result: VerificationPipelineResult | null;
  error: string | null;
  logs: string[];
}

// ============================================
// Helper — extract a user-friendly error message from unknown errors
// ============================================
const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error && error.message) return error.message;
  return "Verification failed. Please try again.";
};

// ============================================
// useVerify — Main export
// ============================================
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

  // ============================================
  // verify — Kick off the pipeline with the given address and force flag
  // ============================================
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
