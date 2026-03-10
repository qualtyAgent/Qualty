import { API_BASE_URL } from "../../constants/api";
import apiClient from "../client";
import { sseRequest } from "../sse";
import type { SprintResult, SprintStatusResponse } from "../types/sprinter";

/**
 * Fetches the sprint status for a token.
 * Returns `{ status: "completed", result }`, `{ status: "in_progress" }`,
 * or null if no result exists and nothing is running (404).
 */
export const fetchSprintStatus = async (address: string): Promise<SprintStatusResponse | null> => {
  // `validateStatus` lets 404 through without triggering the error interceptor,
  // since "not scanned yet" is an expected outcome, not an error.
  const { status, data } = await apiClient.get<SprintStatusResponse>(`/sprint/${encodeURIComponent(address)}`, {
    validateStatus: (s) => s < 400 || s === 404,
  });

  return status === 404 ? null : data;
};

/**
 * Runs a Sprinter scan on a token's website via SSE.
 *
 * Streams progress logs while the backend fetches token metadata,
 * crawls the website, and checks for CA presence + social link consistency.
 * Resolves with the full {@link SprintResult} containing traffic-light verdicts.
 *
 * Results are cached server-side — pass `force: true` to bypass the cache.
 *
 * @param address - Solana token contract address.
 * @param force   - When true, bypasses the cache and re-crawls.
 * @param onLog   - Called with each SSE log line as it arrives.
 * @returns Sprint result with check verdicts.
 */
export const sprintToken = async (
  address: string,
  force: boolean,
  onLog?: (message: string) => void,
): Promise<SprintResult> => {
  const forceParam = force ? "?force=true" : "";
  const url = `${API_BASE_URL}/sprint/${encodeURIComponent(address)}${forceParam}`;

  // POST because this endpoint triggers side effects (browser crawl, potential token save)
  const result = await sseRequest<SprintResult>(url, { method: "POST" }, { onLog });

  // If the sprint returned a top-level error with no token data, throw
  // so the mutation's onError handler can display it.
  if (result.error && !result.tokenResult) throw new Error(result.error);

  return result;
};
