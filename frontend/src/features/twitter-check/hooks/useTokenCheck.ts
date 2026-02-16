import React, { useState } from "react";

import { checkToken } from "../../../api";
import type { CheckResult } from "../../../api/types";

interface UseTokenCheckResult {
  address: string;
  result: CheckResult | null;
  logs: string[];
  loading: boolean;
  error: string | null;
  setAddress: (value: string) => void;
  handleSubmit: (event: React.SubmitEvent<HTMLFormElement>) => Promise<void>;
}

const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error && error.message) return error.message;
  return "Failed to check token. Please try again.";
};

export const useTokenCheck = (): UseTokenCheckResult => {
  const [address, setAddress] = useState("");
  const [result, setResult] = useState<CheckResult | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.SubmitEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();

    const trimmedAddress = address.trim();
    if (!trimmedAddress) return;

    setError(null);
    setResult(null);
    setLogs([]);
    setLoading(true);

    try {
      const data = await checkToken(trimmedAddress, (message) => {
        setLogs((previous) => [...previous, message]);
      });
      setResult(data);
    } catch (submitError: unknown) {
      setError(getErrorMessage(submitError));
    } finally {
      setLoading(false);
    }
  };

  return {
    address,
    result,
    logs,
    loading,
    error,
    setAddress,
    handleSubmit,
  };
};
