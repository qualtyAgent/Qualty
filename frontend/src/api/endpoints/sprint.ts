import { API_BASE_URL } from "../../constants/api";
import { sseRequest } from "../sse";
import type { SprintResult } from "../types/sprinter";

/**
 * Runs a Sprinter scan on a token's website via SSE.
 *
 * Streams progress logs while the backend fetches token metadata,
 * crawls the website, and checks for CA presence + social link consistency.
 * Resolves with the full {@link SprintResult} containing traffic-light verdicts.
 *
 * @param address - Solana token contract address.
 * @param onLog   - Called with each SSE log line as it arrives.
 * @returns Sprint result with check verdicts.
 */
export const sprintToken = async (address: string, onLog?: (message: string) => void): Promise<SprintResult> => {
  const url = `${API_BASE_URL}/sprint/${encodeURIComponent(address)}`;

  // POST because this endpoint triggers side effects (browser crawl, potential token save)
  const result = await sseRequest<SprintResult>(url, { method: "POST" }, { onLog });

  // If the sprint returned a top-level error with no token data, throw
  // so the mutation's onError handler can display it.
  if (result.error && !result.tokenResult) throw new Error(result.error);

  return result;
};
