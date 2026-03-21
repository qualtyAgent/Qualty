import { create } from "zustand";

import type { MonitorFeedToken, MonitorStats, MonitorStatsPayload } from "./types";

// TODO: replace with a plain hook returning { tokens, isConnected } via useState.
// Nothing outside MonitorPage reads this data, so Zustand adds no value over useState.
// The hook would merge REST (TanStack Query) + WebSocket updates internally.

/** All state fields + actions for the monitor store. */
export interface MonitorState {
  tokens: MonitorFeedToken[];
  isConnected: boolean;
  allTimeStats: MonitorStats;
  todayStats: MonitorStats;

  setTokens: (tokens: MonitorFeedToken[]) => void;
  syncStats: (payload: MonitorStatsPayload) => void;
  sync: (state: Partial<Omit<MonitorState, "sync" | "reset" | "setTokens" | "syncStats">>) => void;
  reset: () => void;
}

const EMPTY_STATS: MonitorStats = { totalLaunched: 0, utilityDetected: 0, verifiedCount: 0, droppedCount: 0 };

const INITIAL_STATE: Omit<MonitorState, "sync" | "reset" | "setTokens" | "syncStats"> = {
  tokens: [],
  isConnected: false,
  allTimeStats: EMPTY_STATS,
  todayStats: EMPTY_STATS,
};

export const useMonitorStore = create<MonitorState>((set) => ({
  ...INITIAL_STATE,

  setTokens: (tokens) => set({ tokens }),

  syncStats: (payload) => set({ allTimeStats: payload.allTime, todayStats: payload.today }),

  sync: (partial) => set(partial),

  reset: () => set(INITIAL_STATE),
}));
