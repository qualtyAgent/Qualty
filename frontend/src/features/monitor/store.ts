import { create } from "zustand";

import type { MonitorFeedToken, MonitorStats, MonitorStatsPayload } from "./types";

// TODO: replace with a plain hook returning { tokens, isConnected } via useState.
// Nothing outside MonitorPage reads this data, so Zustand adds no value over useState.
// The hook would merge REST (TanStack Query) + WebSocket updates internally.

/** All state fields + actions for the monitor store. */
export interface MonitorState {
  /** Tokens currently displayed (from REST, updated by WS). */
  tokens: MonitorFeedToken[];
  /** Whether the WebSocket is currently connected. */
  isConnected: boolean;
  /** Cumulative all-time stats counters. */
  allTimeStats: MonitorStats;
  /** Today's stats counters (reset at midnight UTC). */
  todayStats: MonitorStats;

  /** Replace the full token list (from REST fetch). */
  setTokens: (tokens: MonitorFeedToken[]) => void;
  /** Update both allTime and today stats from a REST or WS payload. */
  syncStats: (payload: MonitorStatsPayload) => void;
  /** Batch-update fields. */
  sync: (state: Partial<Omit<MonitorState, "sync" | "reset" | "setTokens" | "syncStats">>) => void;
  /** Reset all fields to defaults. */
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
