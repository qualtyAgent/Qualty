import { API_BASE_URL } from "../../constants/api";
import { sseRequest } from "../sse";
import type { BrowserVerificationResult, ClaimInstruction } from "../types";

// createVerification — Send claims to the browser agent for verification.
// @param url — The website URL to verify claims against (e.g., the project's homepage)
// @param claims — Array of { claim, passCondition } objects extracted from Twitter analysis
// @param onLog — Optional callback for SSE progress logs
// @param tokenAddress — Optional Solana mint address of the scanned token.
//   Passed to the backend so the browser agent's swap_tokens tool can default
//   to this token and get_wallet_balance can highlight it in balance queries.
export const createVerification = async (
  url: string,
  claims: ClaimInstruction[],
  onLog?: (message: string) => void,
  tokenAddress?: string,
): Promise<BrowserVerificationResult> => {
  return sseRequest<BrowserVerificationResult>(
    `${API_BASE_URL}/verifications`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, claims, tokenAddress }),
    },
    { onLog },
  );
};
