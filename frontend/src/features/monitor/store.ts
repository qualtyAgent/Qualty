import { create } from "zustand";

import type { MonitorFeedToken } from "./types";

// TODO: replace with a plain hook returning { tokens, isConnected } via useState.
// Nothing outside MonitorPage reads this data, so Zustand adds no value over useState.
// The hook would merge REST (TanStack Query) + WebSocket updates internally.

/** All state fields + actions for the monitor store. */
export interface MonitorState {
  /** Tokens currently displayed (from REST, updated by WS). */
  tokens: MonitorFeedToken[];
  /** Whether the WebSocket is currently connected. */
  isConnected: boolean;

  /** Replace the full token list (from REST fetch). */
  setTokens: (tokens: MonitorFeedToken[]) => void;
  /** Batch-update fields. */
  sync: (state: Partial<Omit<MonitorState, "sync" | "reset" | "setTokens">>) => void;
  /** Reset all fields to defaults. */
  reset: () => void;
}

const INITIAL_STATE: Omit<MonitorState, "sync" | "reset" | "setTokens"> = {
  tokens: [],
  isConnected: false,
};

export const useMonitorStore = create<MonitorState>((set) => ({
  ...INITIAL_STATE,

  setTokens: (tokens) => set({ tokens }),

  sync: (partial) => set(partial),

  reset: () => set(INITIAL_STATE),
}));
