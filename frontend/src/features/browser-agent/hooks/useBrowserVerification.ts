import React, { useEffect, useState } from "react";

import { verifyBrowserClaims } from "../../../api";
import type { ClaimInstruction, VerificationResult } from "../../../api/types";
import { consumeBrowserAgentPrefill } from "../../../lib/browser-agent-prefill";

interface UseBrowserVerificationResult {
  url: string;
  claimsText: string;
  structuredClaims: ClaimInstruction[] | null;
  verification: VerificationResult | null;
  logs: string[];
  loading: boolean;
  error: string | null;
  setUrl: (value: string) => void;
  setClaimsText: (value: string) => void;
  clearStructuredClaims: () => void;
  handleSubmit: (event: React.SubmitEvent<HTMLFormElement>) => Promise<void>;
}

const parseManualClaims = (claimsText: string): ClaimInstruction[] => {
  return claimsText
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => ({ claim: line, verify: line }));
};

const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error && error.message) return error.message;
  return "Browser verification failed";
};

export const useBrowserVerification = (): UseBrowserVerificationResult => {
  const [url, setUrl] = useState("");
  const [claimsText, setClaimsText] = useState("");
  const [structuredClaims, setStructuredClaims] = useState<ClaimInstruction[] | null>(null);
  const [verification, setVerification] = useState<VerificationResult | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const prefill = consumeBrowserAgentPrefill();
    if (!prefill) return;

    setUrl(prefill.url);
    setStructuredClaims(prefill.claims);
    setClaimsText("");
  }, []);

  const clearStructuredClaims = (): void => {
    setStructuredClaims(null);
  };

  const handleSubmit = async (event: React.SubmitEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();

    const trimmedUrl = url.trim();
    const claims: ClaimInstruction[] = structuredClaims ?? parseManualClaims(claimsText);

    if (!trimmedUrl || claims.length === 0) return;

    setError(null);
    setVerification(null);
    setLogs([]);
    setLoading(true);

    try {
      const data = await verifyBrowserClaims(trimmedUrl, claims, (message) => {
        setLogs((previous) => [...previous, message]);
      });

      if (data.error && !data.verification) {
        throw new Error(data.error);
      }

      setVerification(data.verification ?? null);
    } catch (submitError: unknown) {
      setError(getErrorMessage(submitError));
    } finally {
      setLoading(false);
    }
  };

  return {
    url,
    claimsText,
    structuredClaims,
    verification,
    logs,
    loading,
    error,
    setUrl,
    setClaimsText,
    clearStructuredClaims,
    handleSubmit,
  };
};
