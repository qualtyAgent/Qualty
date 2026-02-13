import { API_BASE } from "../constants/api";

export interface Token {
  address: string;
  chain: string;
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
  sonnet: number; // Claude Sonnet token cost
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
  tweetsUsed?: string[]; // The top-ranked tweets that were sent to the LLM (up to 50)
  cost?: CostBreakdown; // Per-check cost breakdown (present when APIs were called)
}

export type ClaimStatus = "verified" | "unverified" | "inconclusive";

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
// When version="both", v1 and v2 are populated instead of verification.
export interface TestVerifyResult {
  verification?: VerificationResult;
  v1?: { verification: VerificationResult };
  v2?: { verification: VerificationResult };
  error?: string;
}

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
  version?: "v1" | "v2" | "v3" | "both",
): Promise<TestVerifyResult> => {
  const res = await fetch(`${API_BASE}/test-verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, claims, version: version || "v1" }),
  });

  if (!res.ok || !res.body) {
    const data = await res.json();
    throw new Error(data.error || "Test verify failed");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result: TestVerifyResult | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      try {
        const event = JSON.parse(line.slice(6));
        if (event.type === "log" && onLog) onLog(event.message);
        else if (event.type === "result") result = event.data;
      } catch {}
    }
  }

  if (!result) throw new Error("No result received");
  return result;
};

// Check a token by streaming SSE events from the backend.
// The backend sends "log" events (progress updates) and a final "result" event.
// onLog is called for each progress message so the UI can show live updates.
export const checkToken = async (address: string, onLog?: (message: string) => void): Promise<CheckResult> => {
  const res = await fetch(`${API_BASE}/check/${encodeURIComponent(address)}`);

  // If the response failed or isn't SSE, fall back to JSON parsing.
  // Check res.ok first — a 500 error with a body would otherwise fall
  // through to the SSE reader and produce a confusing "No result" error.
  if (!res.ok || !res.body) {
    const data = await res.json();
    if (data.error && !data.token) throw new Error(data.error);
    return data as CheckResult;
  }

  // Read the SSE stream line by line using a ReadableStream reader.
  // SSE format: "data: {json}\n\n" — we parse each JSON payload and
  // dispatch log events to the UI or resolve the final result.
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result: CheckResult | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    // Append the new chunk to our buffer and process complete lines.
    // SSE messages end with \n\n, so we split on that boundary.
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");

    // Keep the last incomplete line in the buffer for the next chunk
    buffer = lines.pop() || "";

    for (const line of lines) {
      // SSE lines start with "data: " — strip the prefix to get the JSON
      if (!line.startsWith("data: ")) continue;
      const json = line.slice(6);

      try {
        const event = JSON.parse(json);

        if (event.type === "log" && onLog) {
          // Progress update — forward to the UI
          onLog(event.message);
        } else if (event.type === "result") {
          // Final result — store it to return after the stream ends
          result = event.data as CheckResult;
        }
      } catch {
        // Skip malformed JSON lines (shouldn't happen but be safe)
      }
    }
  }

  if (!result) throw new Error("No result received from server");
  if (result.error && !result.token) throw new Error(result.error);
  return result;
};
