import apiClient from "../client";
import type { VerificationStatusResponse } from "../types";

/**
 * Fetches the current verification lifecycle state for a token.
 *
 * The `/dashboard/:address` page polls this endpoint to decide what to render:
 * - `not_found` → start SSE pipeline
 * - `processing` → show "extraction in progress" notice
 * - `queued` → show token card + claims + job progress
 * - `completed` → show full results with claim verdicts
 *
 * @param address - Solana token contract address.
 */
export const fetchVerificationStatus = async (address: string): Promise<VerificationStatusResponse> => {
  const { data } = await apiClient.get<VerificationStatusResponse>(
    `/verifications/${encodeURIComponent(address)}/status`,
  );

  return data;
};
