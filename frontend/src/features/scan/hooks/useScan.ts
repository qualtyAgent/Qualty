import React from "react";

// ============================================
// useScan.ts — Unified scan pipeline hook
// ============================================
// Chains two sequential SSE calls into a single end-to-end flow:
//   Phase 1 (tokenCheck): GET /tokens/:address/check → token metadata + Twitter claims
//   Phase 2 (browserVerify): POST /browser-verifications → verify extracted claims
//
// Phase 2 auto-starts when Phase 1 produces claims AND a website URL.
// If either is missing, Phase 2 is skipped with a reason string.
// Results render progressively — token card + claims appear before verification.


import { checkToken, createVerification } from "../../../api";
import type { CheckResult, VerificationResult } from "../../../api/types";

// ============================================
// Phase type — tracks where we are in the pipeline
// ============================================
// idle         → nothing running, form is enabled
// tokenCheck   → Phase 1 SSE streaming (fetching token + extracting claims)
// browserVerify → Phase 2 SSE streaming (browser agent verifying claims)
// done         → all phases complete (or skipped/errored)
export type ScanPhase = "idle" | "tokenCheck" | "browserVerify" | "done";

// ============================================
// Hook return type
// ============================================
interface UseScanResult {
  // Input
  address: string;
  setAddress: (value: string) => void;

  // Pipeline state
  phase: ScanPhase;
  loading: boolean; // True when any SSE call is in progress
  error: string | null;

  // Phase 1 results (available once tokenCheck completes)
  checkResult: CheckResult | null;

  // Phase 2 results (available once browserVerify completes)
  verification: VerificationResult | null;

  // Why Phase 2 was skipped (null if it ran or hasn't been evaluated)
  skipReason: string | null;

  // Unified log panel — accumulates logs from both phases
  logs: string[];

  // Actions
  handleSubmit: (event: React.FormEvent<HTMLFormElement>) => Promise<void>;
}

// ============================================
// Helper — extract a user-friendly error message from unknown errors
// ============================================
const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error && error.message) return error.message;
  return "Scan failed. Please try again.";
};

// ============================================
// useScan — Main export
// ============================================
export const useScan = (): UseScanResult => {
  const [address, setAddress] = React.useState("");
  const [phase, setPhase] = React.useState<ScanPhase>("idle");
  const [error, setError] = React.useState<string | null>(null);
  const [checkResult, setCheckResult] = React.useState<CheckResult | null>(null);
  const [verification, setVerification] = React.useState<VerificationResult | null>(null);
  const [skipReason, setSkipReason] = React.useState<string | null>(null);
  const [logs, setLogs] = React.useState<string[]>([]);

  // Helper to append a single log line to the unified panel
  const appendLog = (message: string): void => {
    setLogs((prev) => [...prev, message]);
  };

  // ============================================
  // handleSubmit — Run the full pipeline
  // ============================================
  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();

    const trimmedAddress = address.trim();
    if (!trimmedAddress) return;

    // Reset all state for a fresh scan
    setPhase("tokenCheck");
    setError(null);
    setCheckResult(null);
    setVerification(null);
    setSkipReason(null);
    setLogs([]);

    // ---- PHASE 1: Token Check ----
    // Fetches token metadata from DexScreener, classifies the domain,
    // and extracts claims from the project's X/Twitter account.
    let result: CheckResult;
    try {
      result = await checkToken(trimmedAddress, (message) => {
        appendLog(message);
      });
      setCheckResult(result);
    } catch (submitError: unknown) {
      setError(getErrorMessage(submitError));
      setPhase("done");
      return;
    }

    // If the token check itself returned an error (e.g. bad address, no pairs)
    if (result.error && !result.token) {
      setError(result.error);
      setPhase("done");
      return;
    }

    // ---- Evaluate whether to run Phase 2 ----
    const claims = result.twitter?.claims ?? [];
    const website = result.token?.website ?? "";

    // No Twitter account linked → can't extract claims
    if (!result.twitter) {
      setSkipReason("No X/Twitter account linked to this token");
      setPhase("done");
      return;
    }

    // Twitter account found but no claims extracted
    if (claims.length === 0) {
      setSkipReason("No live feature claims found in X account");
      setPhase("done");
      return;
    }

    // Claims found but no website to test against
    if (!website) {
      setSkipReason("No website URL found for this token");
      setPhase("done");
      return;
    }

    // ---- PHASE 2: Browser Verification ----
    // Sends the extracted claims + website URL to the browser agent,
    // which opens the site in Playwright and verifies each claim.
    setPhase("browserVerify");
    appendLog("--- Starting browser verification ---");

    // Map claims to the format the browser verification endpoint expects
    const claimInstructions = claims.map((c) => ({
      claim: c.claim,
      passCondition: c.passCondition,
    }));

    try {
      // Pass the token address (trimmedAddress) so the browser agent's swap_tokens
      // tool can default to the scanned token when acquiring tokens for verification.
      const verifyResult = await createVerification(
        website,
        claimInstructions,
        (message) => {
          appendLog(message);
        },
        trimmedAddress,
      );

      // If the browser agent returned an error with no verification data, throw
      if (verifyResult.error && !verifyResult.verification) {
        throw new Error(verifyResult.error);
      }

      setVerification(verifyResult.verification ?? null);
    } catch (submitError: unknown) {
      // Phase 2 failed — show error but keep Phase 1 results visible
      setError(getErrorMessage(submitError));
    }

    setPhase("done");
  };

  return {
    address,
    setAddress,
    phase,
    loading: phase === "tokenCheck" || phase === "browserVerify",
    error,
    checkResult,
    verification,
    skipReason,
    logs,
    handleSubmit,
  };
};
