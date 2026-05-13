import { renderHook } from "vitest-browser-react";

import type { MonitorWsMessage } from "@/features/monitor/types";

import { createQueryWrapper } from "../helpers/render";
import { mockMonitorFeedToken, mockMonitorStatsPayload, mockMonitorTokensResponse } from "../mocks/factories";

// ── Mocks ─────────────────────────────────────────────────────────────

const fetchMonitoredTokensPaginatedMock = vi.fn();
const fetchMonitorStatsMock = vi.fn();

vi.mock("@/features/monitor/api", () => ({
  fetchMonitoredTokensPaginated: (...args: unknown[]) => fetchMonitoredTokensPaginatedMock(...args),
  fetchMonitorStats: (...args: unknown[]) => fetchMonitorStatsMock(...args),
}));

// ── WebSocket mock ────────────────────────────────────────────────────

type WsHandler = ((event: { data: string }) => void) | null;

/** Minimal WebSocket stub that captures event handlers for test control. */
class MockWebSocket {
  static instances: MockWebSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: WsHandler = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;

  constructor(public url: string) {
    MockWebSocket.instances.push(this);
  }

  /** Simulate the server sending a typed message. */
  send(message: MonitorWsMessage): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  /** Simulate sending raw string data (for malformed JSON tests). */
  sendRaw(data: string): void {
    this.onmessage?.({ data });
  }

  close(): void {
    this.closed = true;
  }

  static reset(): void {
    MockWebSocket.instances = [];
  }

  static latest(): MockWebSocket {
    return MockWebSocket.instances[MockWebSocket.instances.length - 1];
  }
}

const OriginalWebSocket = globalThis.WebSocket;

// ── Test suite ────────────────────────────────────────────────────────

describe("useMonitorFeed", () => {
  beforeEach(() => {
    fetchMonitoredTokensPaginatedMock.mockReset();
    fetchMonitorStatsMock.mockReset();
    MockWebSocket.reset();
    vi.stubGlobal("WebSocket", MockWebSocket);

    // Default: REST returns empty data so tests can focus on WS behavior
    fetchMonitoredTokensPaginatedMock.mockResolvedValue(mockMonitorTokensResponse({ items: [], total: 0 }));
    fetchMonitorStatsMock.mockResolvedValue(mockMonitorStatsPayload());
  });

  afterEach(() => {
    vi.stubGlobal("WebSocket", OriginalWebSocket);
  });

  // Helper: import the hook lazily (after mocks are in place)
  const renderFeed = async () => {
    const { useMonitorFeed } = await import("@/features/monitor/hooks/useMonitorFeed");
    const { Wrapper } = createQueryWrapper();
    return renderHook(() => useMonitorFeed(), { wrapper: Wrapper });
  };

  // ── REST data flow ──────────────────────────────────────────────────

  test("loads tokens from REST", async () => {
    const tokens = [mockMonitorFeedToken({ address: "A" }), mockMonitorFeedToken({ address: "B" })];
    fetchMonitoredTokensPaginatedMock.mockResolvedValue(mockMonitorTokensResponse({ items: tokens, total: 2 }));

    const { result } = await renderFeed();

    await vi.waitFor(() => {
      expect(result.current.tokens).toHaveLength(2);
    });
    expect(result.current.tokens[0].address).toBe("A");
    expect(result.current.tokens[1].address).toBe("B");
  });

  test("loads stats from REST", async () => {
    const stats = mockMonitorStatsPayload({
      allTime: { totalLaunched: 999, utilityDetected: 50, verifiedCount: 20, droppedCount: 30 },
    });
    fetchMonitorStatsMock.mockResolvedValue(stats);

    const { result } = await renderFeed();

    await vi.waitFor(() => {
      expect(result.current.allTimeStats.totalLaunched).toBe(999);
    });
    expect(result.current.todayStats).toEqual(stats.today);
  });

  test("isLoading is true while REST data is pending", async () => {
    fetchMonitoredTokensPaginatedMock.mockReturnValue(new Promise(() => {})); // never resolves

    const { result } = await renderFeed();

    await vi.waitFor(() => {
      expect(result.current.isLoading).toBe(true);
    });
  });

  // ── WebSocket connection ────────────────────────────────────────────

  test("connects to WebSocket and sets isConnected on open", async () => {
    const { result } = await renderFeed();

    const ws = MockWebSocket.latest();
    expect(ws).toBeDefined();
    expect(ws.url).toContain("/ws/monitor");

    ws.onopen!();

    await vi.waitFor(() => {
      expect(result.current.isConnected).toBe(true);
    });
  });

  test("sets isConnected to false on close", async () => {
    const { result } = await renderFeed();

    const ws = MockWebSocket.latest();
    ws.onopen!();

    await vi.waitFor(() => {
      expect(result.current.isConnected).toBe(true);
    });

    ws.onclose!();

    await vi.waitFor(() => {
      expect(result.current.isConnected).toBe(false);
    });
  });

  test("reconnects with exponential backoff after close", async () => {
    vi.useFakeTimers();

    await renderFeed();

    const ws1 = MockWebSocket.latest();
    ws1.onclose!();

    // First reconnect after 1000ms
    expect(MockWebSocket.instances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(MockWebSocket.instances).toHaveLength(2);

    // Second close → reconnect after 2000ms
    const ws2 = MockWebSocket.latest();
    ws2.onclose!();
    await vi.advanceTimersByTimeAsync(1999);
    expect(MockWebSocket.instances).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(MockWebSocket.instances).toHaveLength(3);

    vi.useRealTimers();
  });

  test("backoff resets to 1000ms after successful open", async () => {
    vi.useFakeTimers();

    await renderFeed();

    // Close → reconnect after 1s
    MockWebSocket.latest().onclose!();
    await vi.advanceTimersByTimeAsync(1000);
    expect(MockWebSocket.instances).toHaveLength(2);

    // Open → resets backoff, then close again → should reconnect after 1s, not 2s
    MockWebSocket.latest().onopen!();
    MockWebSocket.latest().onclose!();
    await vi.advanceTimersByTimeAsync(1000);
    expect(MockWebSocket.instances).toHaveLength(3);

    vi.useRealTimers();
  });

  test("onerror does not crash (close handles reconnection)", async () => {
    await renderFeed();

    const ws = MockWebSocket.latest();
    // Should not throw
    expect(() => ws.onerror!()).not.toThrow();
  });

  test("cleanup closes WebSocket and cancels pending reconnect", async () => {
    vi.useFakeTimers();

    const { unmount } = await renderFeed();

    const ws = MockWebSocket.latest();
    ws.onclose!(); // triggers reconnect timer

    unmount();

    // Advancing timers should NOT create a new WS (unmounted guard)
    await vi.advanceTimersByTimeAsync(5000);
    expect(MockWebSocket.instances).toHaveLength(1);

    vi.useRealTimers();
  });

  test("onclose after unmount does not schedule reconnect", async () => {
    vi.useFakeTimers();

    const { unmount } = await renderFeed();

    const ws = MockWebSocket.latest();
    unmount();

    // Fire onclose after unmount — unmountedRef guard in onclose prevents reconnect
    ws.onclose!();
    await vi.advanceTimersByTimeAsync(5000);
    expect(MockWebSocket.instances).toHaveLength(1);

    vi.useRealTimers();
  });

  test("connect called after unmount does not create new WebSocket", async () => {
    vi.useFakeTimers();

    const { unmount } = await renderFeed();

    // Close triggers a reconnect timer (1000ms)
    const ws1 = MockWebSocket.latest();
    ws1.onclose!();

    // Unmount before the reconnect timer fires — clears the timer
    unmount();

    // Manually advance past the backoff — the unmounted guard in connect() prevents a new WS
    // The timer was cleared in cleanup, but let's also verify the guard works
    // by simulating what would happen if cleanup didn't clear the timer
    await vi.advanceTimersByTimeAsync(2000);
    expect(MockWebSocket.instances).toHaveLength(1);

    vi.useRealTimers();
  });

  // ── WebSocket message handling ──────────────────────────────────────

  test("init message is ignored", async () => {
    const { result } = await renderFeed();

    const ws = MockWebSocket.latest();
    ws.onopen!();
    ws.send({ type: "init" });

    // Tokens should remain whatever REST returned (empty default)
    await vi.waitFor(() => {
      expect(result.current.isConnected).toBe(true);
    });
    expect(result.current.tokens).toEqual([]);
  });

  test("token message prepends new token", async () => {
    const existing = mockMonitorFeedToken({ address: "existing" });
    fetchMonitoredTokensPaginatedMock.mockResolvedValue(mockMonitorTokensResponse({ items: [existing] }));

    const { result } = await renderFeed();

    await vi.waitFor(() => {
      expect(result.current.tokens).toHaveLength(1);
    });

    const ws = MockWebSocket.latest();
    ws.onopen!();
    const newToken = mockMonitorFeedToken({ address: "new-token" });
    ws.send({ type: "token", data: newToken });

    await vi.waitFor(() => {
      expect(result.current.tokens).toHaveLength(2);
    });
    expect(result.current.tokens[0].address).toBe("new-token");
    expect(result.current.tokens[1].address).toBe("existing");
  });

  test("token message with duplicate address is ignored", async () => {
    const existing = mockMonitorFeedToken({ address: "dup" });
    fetchMonitoredTokensPaginatedMock.mockResolvedValue(mockMonitorTokensResponse({ items: [existing] }));

    const { result } = await renderFeed();

    await vi.waitFor(() => {
      expect(result.current.tokens).toHaveLength(1);
    });

    const ws = MockWebSocket.latest();
    ws.onopen!();
    ws.send({ type: "token", data: mockMonitorFeedToken({ address: "dup" }) });

    // Wait a tick to confirm no change
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(result.current.tokens).toHaveLength(1);
  });

  test("status_change message updates only the matching token", async () => {
    const tokens = [
      mockMonitorFeedToken({ address: "addr1", status: "monitoring" }),
      mockMonitorFeedToken({ address: "addr2", status: "monitoring" }),
    ];
    fetchMonitoredTokensPaginatedMock.mockResolvedValue(mockMonitorTokensResponse({ items: tokens, total: 2 }));

    const { result } = await renderFeed();

    await vi.waitFor(() => {
      expect(result.current.tokens).toHaveLength(2);
    });

    const ws = MockWebSocket.latest();
    ws.onopen!();
    ws.send({ type: "status_change", address: "addr1", status: "in_queue" });

    await vi.waitFor(() => {
      expect(result.current.tokens[0].status).toBe("in_queue");
    });
    expect(result.current.tokens[1].status).toBe("monitoring");
  });

  test("status_change with unknown status is dropped (forward-compat guard for stale clients)", async () => {
    const tokens = [mockMonitorFeedToken({ address: "addr1", status: "monitoring" })];
    fetchMonitoredTokensPaginatedMock.mockResolvedValue(mockMonitorTokensResponse({ items: tokens, total: 1 }));

    const { result } = await renderFeed();

    await vi.waitFor(() => {
      expect(result.current.tokens).toHaveLength(1);
    });

    const ws = MockWebSocket.latest();
    ws.onopen!();
    // Simulate a backend that has shipped a new status the FE doesn't yet recognise.
    ws.send({ type: "status_change", address: "addr1", status: "future_status_we_dont_know" });

    // Wait a tick and confirm the row is unchanged (not silently mis-rendered or removed).
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(result.current.tokens).toHaveLength(1);
    expect(result.current.tokens[0].status).toBe("monitoring");
  });

  test("status_change with terminal status removes token from list", async () => {
    const tokens = [
      mockMonitorFeedToken({ address: "addr1", status: "verifying" }),
      mockMonitorFeedToken({ address: "addr2", status: "monitoring" }),
    ];
    fetchMonitoredTokensPaginatedMock.mockResolvedValue(mockMonitorTokensResponse({ items: tokens, total: 2 }));

    const { result } = await renderFeed();

    await vi.waitFor(() => {
      expect(result.current.tokens).toHaveLength(2);
    });

    const ws = MockWebSocket.latest();
    ws.onopen!();
    ws.send({ type: "status_change", address: "addr1", status: "verification_complete" });

    await vi.waitFor(() => {
      expect(result.current.tokens).toHaveLength(1);
    });
    expect(result.current.tokens[0].address).toBe("addr2");
  });

  test("token_update message updates only the matching token's market cap", async () => {
    const tokens = [
      mockMonitorFeedToken({ address: "addr1" }),
      mockMonitorFeedToken({ address: "addr2", marketCapSol: 10 }),
    ];
    fetchMonitoredTokensPaginatedMock.mockResolvedValue(mockMonitorTokensResponse({ items: tokens, total: 2 }));

    const { result } = await renderFeed();

    await vi.waitFor(() => {
      expect(result.current.tokens).toHaveLength(2);
    });

    const ws = MockWebSocket.latest();
    ws.onopen!();
    ws.send({ type: "token_update", address: "addr1", marketCapSol: 42, marketCapUsd: 6300 });

    await vi.waitFor(() => {
      expect(result.current.tokens[0].marketCapSol).toBe(42);
    });
    expect(result.current.tokens[0].marketCapUsd).toBe(6300);
    expect(result.current.tokens[1].marketCapSol).toBe(10);
  });

  test("token_removed message removes token from list", async () => {
    const tokens = [mockMonitorFeedToken({ address: "keep" }), mockMonitorFeedToken({ address: "remove" })];
    fetchMonitoredTokensPaginatedMock.mockResolvedValue(mockMonitorTokensResponse({ items: tokens, total: 2 }));

    const { result } = await renderFeed();

    await vi.waitFor(() => {
      expect(result.current.tokens).toHaveLength(2);
    });

    const ws = MockWebSocket.latest();
    ws.onopen!();
    ws.send({ type: "token_removed", address: "remove" });

    await vi.waitFor(() => {
      expect(result.current.tokens).toHaveLength(1);
    });
    expect(result.current.tokens[0].address).toBe("keep");
  });

  test("stats message updates allTimeStats and todayStats", async () => {
    const { result } = await renderFeed();

    // Wait for REST stats to settle first
    await vi.waitFor(() => {
      expect(result.current.allTimeStats.totalLaunched).toBe(500);
    });

    const ws = MockWebSocket.latest();
    ws.onopen!();

    // Now update REST mock so any refetch returns the same values as WS (prevents overwrite)
    const newStats = mockMonitorStatsPayload({
      allTime: { totalLaunched: 1000, utilityDetected: 100, verifiedCount: 50, droppedCount: 50 },
      today: { totalLaunched: 80, utilityDetected: 8, verifiedCount: 4, droppedCount: 4 },
    });
    fetchMonitorStatsMock.mockResolvedValue(newStats);
    ws.send({ type: "stats", data: newStats });

    await vi.waitFor(() => {
      expect(result.current.allTimeStats.totalLaunched).toBe(1000);
    });
    expect(result.current.todayStats.totalLaunched).toBe(80);
  });

  test("unknown message type is ignored", async () => {
    const token = mockMonitorFeedToken({ address: "addr1" });
    fetchMonitoredTokensPaginatedMock.mockResolvedValue(mockMonitorTokensResponse({ items: [token] }));

    const { result } = await renderFeed();

    await vi.waitFor(() => {
      expect(result.current.tokens).toHaveLength(1);
    });

    const ws = MockWebSocket.latest();
    ws.onopen!();
    ws.sendRaw(JSON.stringify({ type: "unknown_type", data: {} }));

    // State unchanged — no crash
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(result.current.tokens).toHaveLength(1);
  });

  test("malformed JSON is silently ignored", async () => {
    const { result } = await renderFeed();

    const ws = MockWebSocket.latest();
    ws.onopen!();
    ws.sendRaw("not valid json{{{");

    // Should not crash — state unchanged
    await vi.waitFor(() => {
      expect(result.current.isConnected).toBe(true);
    });
  });
});
