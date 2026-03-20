import { useMonitorStore } from "../../src/features/monitor/store";
import type { MonitorFeedToken } from "../../src/features/monitor/types";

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

describe("useMonitorStore", () => {
  beforeEach(() => {
    useMonitorStore.getState().reset();
  });

  it("initializes with empty state", () => {
    const state = useMonitorStore.getState();
    expect(state.tokens).toEqual([]);
    expect(state.isConnected).toBe(false);
  });

  it("setTokens replaces the full token list", () => {
    const tokens = [mockToken({ address: "A" }), mockToken({ address: "B" })];
    useMonitorStore.getState().setTokens(tokens);
    expect(useMonitorStore.getState().tokens).toEqual(tokens);
  });

  it("sync updates partial state", () => {
    useMonitorStore.getState().sync({ isConnected: true });
    expect(useMonitorStore.getState().isConnected).toBe(true);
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
    useMonitorStore.getState().reset();

    const state = useMonitorStore.getState();
    expect(state.tokens).toEqual([]);
    expect(state.isConnected).toBe(false);
  });
});
