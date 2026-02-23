import { API_BASE_URL } from "../../constants/api";
import { sseRequest } from "../sse";
import type { VerificationPipelineResult } from "../types";

/**
 * Runs the unified verification pipeline for a token address.
 *
 * Streams SSE logs as the pipeline progresses through each stage
 * (metadata fetch → claim extraction → browser verification), then
 * resolves with the full {@link VerificationPipelineResult}.
 *
 * @param address - Solana token contract address.
 * @param force   - When `true`, bypasses the cache and re-runs all stages.
 * @param onLog   - Called with each SSE log line as it arrives.
 * @returns Unified pipeline result with all stage outputs.
 */
export const verifyToken = async (
  address: string,
  force: boolean,
  onLog?: (message: string) => void,
): Promise<VerificationPipelineResult> => {
  // Build the URL with optional force query param
  const forceParam = force ? "?force=true" : "";
  const url = `${API_BASE_URL}/verifications/${encodeURIComponent(address)}${forceParam}`;

  const result = await sseRequest<VerificationPipelineResult>(url, {}, { onLog });

  // If the pipeline returned a top-level error with no token data, throw
  // so the mutation's onError handler can display it.
  if (result.error && !result.tokenResult) throw new Error(result.error);

  return result;
};
