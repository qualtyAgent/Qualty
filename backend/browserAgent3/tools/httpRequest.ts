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
  try {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      return { text: `Invalid URL scheme. Only http/https allowed.`, guidanceRequested: false };
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), HTTP_TIMEOUT);

    const options: RequestInit = { method, signal: controller.signal };
    if (body && method === "POST") {
      options.body = body;
      options.headers = { "Content-Type": "application/json" };
    }

    const res = await fetch(url, options);
    clearTimeout(timeout);

    const responseBody = await res.text();
    const truncated = responseBody.slice(0, 8000);

    return {
      text: `HTTP ${res.status} ${method} ${parsed.pathname}\nHeaders: content-type=${res.headers.get("content-type") || "unknown"}\nBody (${responseBody.length} chars, truncated to 8KB):\n${truncated}`,
      guidanceRequested: false,
    };
  } catch (err: any) {
    return { text: `HTTP ${method} failed for ${url}: ${err.message}`, guidanceRequested: false };
  }
}
