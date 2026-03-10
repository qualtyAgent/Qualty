import { API_BASE_URL } from "../../constants/api";
import { sseRequest } from "../sse";
import type { VerificationPipelineResult } from "../types";

/**
 * Runs the verification pipeline for a token address via SSE.
 *
 * Streams SSE logs as the pipeline progresses through stages 1+2
 * (metadata fetch → claim extraction), then enqueues stage 3
 * (browser verification) as a BullMQ job. Resolves with the full
 * {@link VerificationPipelineResult} including a `jobId` for polling.
 *
 * @param address - Solana token contract address.
 * @param force   - When `true`, skips the "already verified" check and re-enqueues stage 3.
 * @param onLog   - Called with each SSE log line as it arrives.
 * @returns Unified pipeline result with all stage outputs + jobId.
 */
export const verifyToken = async (
  address: string,
  force: boolean,
  onLog?: (message: string) => void,
): Promise<VerificationPipelineResult> => {
  // Build the URL with query params
  const params = new URLSearchParams();
  if (force) params.append("force", "true");
  const queryString = params.toString();
  const url = `${API_BASE_URL}/verifications/${encodeURIComponent(address)}${queryString ? `?${queryString}` : ""}`;

  // POST because this endpoint triggers side effects (saves to DB, enqueues jobs)
  const result = await sseRequest<VerificationPipelineResult>(url, { method: "POST" }, { onLog });

  // If the pipeline returned a top-level error with no token data, throw
  // so the mutation's onError handler can display it.
  if (result.error && !result.tokenResult) throw new Error(result.error);

  return result;
};
