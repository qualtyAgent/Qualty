/** Options for the SSE request stream. */
interface SseRequestOptions {
  /** Called with each `log` event message as it arrives from the backend. */
  onLog?: (message: string) => void;
}

/**
 * Shape of a single SSE event from the backend.
 *
 * - `{ type: "log", message: string }` — progress messages during processing
 * - `{ type: "result", data: T }` — final payload, sent once at the end
 */
type SseEvent<T> =
  | { type: "log"; message: string }
  | { type: "result"; data: T }
  | { type: string; [key: string]: unknown };

/**
 * Streams Server-Sent Events from a URL, forwarding `log` events via the
 * `onLog` callback and resolving with the final `result` event data.
 *
 * @param url          - SSE endpoint URL.
 * @param fetchOptions - Extra options passed to `fetch()`.
 * @param options      - SSE-specific options (log callback).
 * @returns The parsed `result` event payload.
 */
export const sseRequest = async <T>(
  url: string,
  fetchOptions: RequestInit = {},
  { onLog }: SseRequestOptions = {},
): Promise<T> => {
  const response = await fetch(url, fetchOptions);

  if (!response.ok || !response.body) {
    let message = `Request to ${url} failed`;

    try {
      const data = (await response.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      // Response body might not be JSON (network/proxy failures)
    }

    throw new Error(message);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result: T | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;

      try {
        const event = JSON.parse(line.slice(6)) as SseEvent<T>;

        if (event.type === "log" && typeof event.message === "string") {
          onLog?.(event.message);
        }

        if (event.type === "result") {
          // Cast needed because the catch-all union member overlaps with "result",
          // preventing TypeScript from narrowing event.data to T
          result = (event as { type: "result"; data: T }).data;
        }
      } catch {
        // Ignore malformed lines and keep reading stream
      }
    }
  }

  if (!result) {
    throw new Error("No result received from server");
  }

  return result;
};
