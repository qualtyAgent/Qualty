import type { VerificationResult } from "./verification";

export interface BrowserVerificationResult {
  verification?: VerificationResult;
  error?: string;
}
