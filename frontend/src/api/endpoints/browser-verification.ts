import { API_BASE_URL } from "../../constants/api";
import { sseRequest } from "../sse";
import type { BrowserVerificationResult, ClaimInstruction } from "../types";

export const verifyBrowserClaims = async (
  url: string,
  claims: ClaimInstruction[],
  onLog?: (message: string) => void,
): Promise<BrowserVerificationResult> => {
  return sseRequest<BrowserVerificationResult>(
    `${API_BASE_URL}/browser-verifications`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, claims }),
    },
    { onLog },
  );
};
