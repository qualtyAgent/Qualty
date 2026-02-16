import { API_BASE_URL } from "../constants/api";

export interface Token {
  address: string;
  name: string;
  symbol: string;
  image: string;
  website: string;
  websites: { url: string; label: string }[];
  twitter?: string;
  telegram?: string;
  marketCap: number;
  liquidity: number;
  dexUrl: string;
}

export interface Tier1Result {
  passed: boolean;
  domainType?: string;
  reason?: string;
}

// Cost breakdown for a single token check — mirrors backend CostBreakdown.
// Each field is a dollar amount (e.g. 0.04 = four cents).
export interface CostBreakdown {
  socialData: number; // SocialData API cost (profile + tweet pages)
  llm: number; // LLM token cost
  total: number; // Sum of all costs
}

// A single extracted claim — structured so a browser agent can use the
// `verify` field as a test instruction to check the project's website.
export interface ExtractedClaim {
  claim: string; // Short display label, e.g. "Token swap aggregator"
  mentions: number; // How many tweets referenced this claim
  verify: string; // Actionable test instruction for browser agent
  details?: string[]; // Sub-features, updates, or specifics under this claim
}

export interface TwitterAnalysis {
  handle: string;
  bio: string;
  followers: number;
  claims: ExtractedClaim[]; // Sonnet-extracted claims with verification instructions
  tweetsUsed?: string[]; // All tweets sent to the LLM for claim extraction
  cost?: CostBreakdown; // Per-check cost breakdown (present when APIs were called)
}

export type ClaimStatus = "verified" | "larp" | "inconclusive";

export interface ClaimVerification {
  claim: string;
  status: ClaimStatus;
  evidence: string;
}

export interface VerificationResult {
  verified: ClaimVerification[];
  stepsUsed: number;
  totalTimeMs: number;
  apiCost?: number;
  llmCalls?: number;
  error?: string;
}

export interface CheckResult {
  token: Token;
  tier1: Tier1Result | null;
  twitter: TwitterAnalysis | null;
  error?: string;
}

// Result type for the browser agent test endpoint.
export interface TestVerifyResult {
  verification?: VerificationResult;
  error?: string;
}

// Normalize browser-verification claims so the backend always receives
// objects with explicit { claim, verify } strings.
const normalizeBrowserVerificationClaims = (
  claims: (string | { claim: string; verify: string })[],
): { claim: string; verify: string }[] => {
  const normalized: { claim: string; verify: string }[] = [];

  for (const rawClaim of claims) {
    if (typeof rawClaim === "string") {
      const text = rawClaim.trim();
      if (!text) continue;
      normalized.push({ claim: text, verify: text });
      continue;
    }

    const claimText = (rawClaim.claim || "").trim();
    const verifyText = (rawClaim.verify || "").trim();
    const resolvedClaim = claimText || verifyText;
    const resolvedVerify = verifyText || claimText;
    if (!resolvedClaim || !resolvedVerify) continue;

    normalized.push({
      claim: resolvedClaim,
      verify: resolvedVerify,
    });
  }

  return normalized;
};

// ====================================================================
// SSE-backed API client
// ====================================================================
// All backend endpoints stream responses as Server-Sent Events (SSE).
// Each SSE message is a JSON object with a `type` field:
//   - "log"    → progress update  (forwarded to an optional onLog callback)
//   - "result" → final payload    (returned as the resolved value)
//
// `sseRequest` encapsulates the shared fetch + SSE-reading logic so
// individual endpoint functions only need to describe *what* to call,
// not *how* to consume the stream.
// ====================================================================

// Options accepted by every SSE request.
// `onLog` is optional — when provided, every "log" event from the
// backend is forwarded to it so the UI can display live progress.
interface SseRequestOptions {
  onLog?: (message: string) => void;
}

// Send a request to `path` (relative to API_BASE_URL) and consume the
// SSE stream, returning the final "result" payload typed as `T`.
//
// How it works:
//   1. Fire a fetch with the supplied RequestInit (method, body, etc.).
//   2. If the response isn't OK or has no body, parse the JSON error.
//   3. Otherwise read the body as an SSE stream line-by-line:
//      - "log" events are forwarded to `onLog`.
//      - The first "result" event is captured and returned.
//   4. After the stream ends, throw if no result was received.
const sseRequest = async <T>(
  path: string,
  fetchOptions: RequestInit = {},
  { onLog }: SseRequestOptions = {},
): Promise<T> => {
  const res = await fetch(`${API_BASE_URL}${path}`, fetchOptions);

  // If the response failed or has no streamable body, fall back to
  // plain JSON parsing so we can surface the server's error message.
  if (!res.ok || !res.body) {
    const data = await res.json();
    throw new Error(data.error || `Request to ${path} failed`);
  }

  // Read the SSE stream line by line using a ReadableStream reader.
  // SSE format: "data: {json}\n\n" — we parse each JSON payload and
  // dispatch log events to the UI or capture the final result.
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result: T | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    // Append the new chunk to our buffer and process complete lines.
    // SSE messages end with \n\n, so we split on newline boundaries.
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");

    // Keep the last (possibly incomplete) line in the buffer for the
    // next chunk — everything before it is a complete line.
    buffer = lines.pop() || "";

    for (const line of lines) {
      // SSE lines start with "data: " — skip anything else (blank
      // lines, comments, etc.) and strip the prefix to get raw JSON.
      if (!line.startsWith("data: ")) continue;

      try {
        const event = JSON.parse(line.slice(6));

        if (event.type === "log" && onLog) {
          // Progress update — forward to the UI callback
          onLog(event.message);
        } else if (event.type === "result") {
          // Final result — store it to return after the stream ends
          result = event.data as T;
        }
      } catch {
        // Skip malformed JSON lines (shouldn't happen but be safe)
      }
    }
  }

  if (!result) throw new Error("No result received from server");
  return result;
};

// ====================================================================
// Public endpoint functions
// ====================================================================

// Test the browser agent directly by passing a website URL and claim instructions.
// Bypasses the full token check pipeline — useful for isolated agent testing.
//
// Claims can be:
//   - Plain strings (manual entry): ["Buy bot widget", "Token swap"]
//   - Structured objects (from X claims): [{ claim: "Buy bot", verify: "Click 'Buy Bot' in nav..." }]
// The backend auto-detects the format and preserves verify hints when provided.
export const testVerify = async (
  url: string,
  claims: (string | { claim: string; verify: string })[],
  onLog?: (message: string) => void,
): Promise<TestVerifyResult> => {
  const normalizedClaims = normalizeBrowserVerificationClaims(claims);

  return sseRequest<TestVerifyResult>(
    "/browser-verifications",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, claims: normalizedClaims }),
    },
    { onLog },
  );
};

// Check a token by streaming SSE events from the backend.
// The backend sends "log" events (progress updates) and a final "result" event.
// onLog is called for each progress message so the UI can show live updates.
export const checkToken = async (address: string, onLog?: (message: string) => void): Promise<CheckResult> => {
  const result = await sseRequest<CheckResult>(`/tokens/${encodeURIComponent(address)}/check`, {}, { onLog });

  // Surface server-side errors that come back inside the result payload
  // (e.g. token not found) — only throw when there's no token data at all,
  // since partial results (token + error) are still useful to display.
  if (result.error && !result.token) throw new Error(result.error);

  return result;
};
