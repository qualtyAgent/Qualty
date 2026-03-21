import { useMonitorStore } from "../../src/features/monitor/store";
import type { MonitorFeedToken, MonitorStats } from "../../src/features/monitor/types";

const mockToken = (overrides: Partial<MonitorFeedToken> = {}): MonitorFeedToken => ({
  address: "TestMint123",
  symbol: "TST",
  name: "TestToken",
  image: null,
  twitterUrl: "https://x.com/test",
  twitterHandle: "test",
  websiteUrl: "https://test.com",
  detectedAt: new Date().toISOString(),
  status: "monitoring",
  ...overrides,
});

const EMPTY_STATS: MonitorStats = { totalLaunched: 0, utilityDetected: 0, verifiedCount: 0, droppedCount: 0 };

describe("useMonitorStore", () => {
  beforeEach(() => {
    useMonitorStore.getState().reset();
  });

  it("initializes with empty state", () => {
    const state = useMonitorStore.getState();
    expect(state.tokens).toEqual([]);
    expect(state.isConnected).toBe(false);
    expect(state.allTimeStats).toEqual(EMPTY_STATS);
    expect(state.todayStats).toEqual(EMPTY_STATS);
  });

  it("setTokens replaces the full token list", () => {
    const tokens = [mockToken({ address: "A" }), mockToken({ address: "B" })];
    useMonitorStore.getState().setTokens(tokens);
    expect(useMonitorStore.getState().tokens).toEqual(tokens);
  });

  it("syncStats updates both allTime and today", () => {
    const allTime: MonitorStats = { totalLaunched: 100, utilityDetected: 5, verifiedCount: 2, droppedCount: 3 };
    const today: MonitorStats = { totalLaunched: 20, utilityDetected: 1, verifiedCount: 0, droppedCount: 1 };
    useMonitorStore.getState().syncStats({ allTime, today });

    const state = useMonitorStore.getState();
    expect(state.allTimeStats).toEqual(allTime);
    expect(state.todayStats).toEqual(today);
  });

  it("partial sync preserves other fields", () => {
    const tokens = [mockToken()];
    useMonitorStore.getState().setTokens(tokens);
    useMonitorStore.getState().sync({ isConnected: true });
    useMonitorStore.getState().sync({ isConnected: false });

    const state = useMonitorStore.getState();
    expect(state.tokens).toEqual(tokens);
    expect(state.isConnected).toBe(false);
  });

  it("reset clears all fields", () => {
    useMonitorStore.getState().setTokens([mockToken()]);
    useMonitorStore.getState().sync({ isConnected: true });
    useMonitorStore.getState().syncStats({
      allTime: { totalLaunched: 50, utilityDetected: 3, verifiedCount: 1, droppedCount: 2 },
      today: { totalLaunched: 10, utilityDetected: 1, verifiedCount: 0, droppedCount: 0 },
    });

    useMonitorStore.getState().reset();

    const state = useMonitorStore.getState();
    expect(state.tokens).toEqual([]);
    expect(state.isConnected).toBe(false);
    expect(state.allTimeStats).toEqual(EMPTY_STATS);
    expect(state.todayStats).toEqual(EMPTY_STATS);
  });
});
