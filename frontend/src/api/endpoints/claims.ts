import { API_BASE_URL } from "../../constants/api";
import type { CheckResult } from "../types";
import { sseRequest } from "../sse";

export const extractClaims = async (address: string, onLog?: (message: string) => void): Promise<CheckResult> => {
  const result = await sseRequest<CheckResult>(
    `${API_BASE_URL}/claims/${encodeURIComponent(address)}/extract`,
    {},
    { onLog },
  );

  if (result.error && !result.token) {
    throw new Error(result.error);
  }

  return result;
};

// Backward-compatible alias used by existing frontend hooks.
export const checkToken = extractClaims;
