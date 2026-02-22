// ============================================
// useVerify.ts — Unified verification pipeline hook
// ============================================
// Wraps the single verification pipeline SSE endpoint in a TanStack Query
// mutation. The backend handles all stages (metadata → claims → verification)
// in one request, streaming SSE logs along the way.
//
// Phases reflect the pipeline state:
//   idle      → nothing running, form is enabled
//   verifying → SSE stream in progress (backend is running the pipeline)
//   done      → stream finished (or errored)

import { useMutation } from "@tanstack/react-query";
import { useState, type SubmitEvent } from "react";

import { verifyToken } from "../../../api";
import type { VerificationPipelineResult } from "../../../api/types";

// ============================================
// Phase type — tracks where we are in the pipeline
// ============================================
// idle      → nothing running, form is enabled
// verifying → SSE stream in progress
// done      → stream finished (success or error)
export type VerificationPhase = "idle" | "verifying" | "done";

// ============================================
// Hook return type
// ============================================
interface UseVerifyResponse {
  // Input
  address: string;
  setAddress: (value: string) => void;

  // Force re-scan toggle — bypasses all cache when enabled
  forceRescan: boolean;
  setForceRescan: (value: boolean) => void;

  // Pipeline state
  phase: VerificationPhase;
  loading: boolean;
  error: string | null;

  // Unified result from the verification pipeline
  result: VerificationPipelineResult | null;

  // Streaming log lines from the backend
  logs: string[];

  // Actions
  handleSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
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
export const useVerify = (): UseVerifyResponse => {
  const [address, setAddress] = useState("");
  const [forceRescan, setForceRescan] = useState(false);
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
    mutationFn: (trimmedAddress: string) =>
      verifyToken(trimmedAddress, forceRescan, (message) => {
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
  // handleSubmit — Kick off the pipeline
  // ============================================
  const handleSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();

    const trimmedAddress = address.trim();
    if (!trimmedAddress) return;

    // Reset all state for a fresh verification
    setPhase("verifying");
    setError(null);
    setResult(null);
    setLogs([]);

    // Fire the mutation — onSuccess/onError handle the rest
    mutation.mutate(trimmedAddress);
  };

  return {
    address,
    setAddress,
    forceRescan,
    setForceRescan,
    phase,
    loading: phase === "verifying",
    error,
    result,
    logs,
    handleSubmit,
  };
};
