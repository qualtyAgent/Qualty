// ============================================
// tools/httpRequest.ts — Make HTTP GET/POST to any URL
// ============================================

// Config for HTTP timeout
import { HTTP_TIMEOUT } from "../config";

// Execute the "http_request" tool — make an HTTP request.
// Returns status code + response body (truncated to 8KB).
export async function executeHttpRequest(
  toolInput: Record<string, unknown>,
): Promise<{ text: string; guidanceRequested: boolean }> {
  const url = toolInput.url as string;
  const method = (toolInput.method as string) || "GET";
  const body = toolInput.body as string | undefined;

  // Declare timeout outside try so the finally block can always clean it up.
  // Without this, if fetch() throws (DNS failure, network error), the abort
  // timer stays in the event loop — a small but accumulating resource leak.
  let timeout: ReturnType<typeof setTimeout> | undefined;

  try {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      return { text: `Invalid URL scheme. Only http/https allowed.`, guidanceRequested: false };
    }
    const controller = new AbortController();
    timeout = setTimeout(() => controller.abort(), HTTP_TIMEOUT);

    const options: RequestInit = { method, signal: controller.signal };
    if (body && method === "POST") {
      options.body = body;
      options.headers = { "Content-Type": "application/json" };
    }

    const res = await fetch(url, options);
    const responseBody = await res.text();
    const truncated = responseBody.slice(0, 8000);

    return {
      text: `HTTP ${res.status} ${method} ${parsed.pathname}\nHeaders: content-type=${res.headers.get("content-type") || "unknown"}\nBody (${responseBody.length} chars, truncated to 8KB):\n${truncated}`,
      guidanceRequested: false,
    };
  } catch (err: any) {
    return { text: `HTTP ${method} failed for ${url}: ${err.message}`, guidanceRequested: false };
  } finally {
    // Always clear the abort timeout — even if fetch() threw, the timer must
    // be cleaned up to prevent event loop leaks across many endpoint probes.
    if (timeout) clearTimeout(timeout);
  }
}
