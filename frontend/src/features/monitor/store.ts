import { create } from "zustand";

import type { MonitorFeedToken } from "./types";

/** All state fields + actions for the monitor store. */
export interface MonitorState {
  /** Tokens currently in the feed (most recent first). */
  tokens: MonitorFeedToken[];
  /** Whether the WebSocket is currently connected. */
  isConnected: boolean;

  /** Batch-update all store fields at once. */
  sync: (state: Partial<Omit<MonitorState, "sync" | "reset">>) => void;
  /** Reset all fields to defaults. */
  reset: () => void;
}

const INITIAL_STATE: Omit<MonitorState, "sync" | "reset"> = {
  tokens: [],
  isConnected: false,
};

/**
 * Global Zustand store for the monitor page.
 *
 * @example
 * ```tsx
 * const tokens = useMonitorStore(s => s.tokens);
 * const isConnected = useMonitorStore(s => s.isConnected);
 * ```
 */
export const useMonitorStore = create<MonitorState>((set) => ({
  ...INITIAL_STATE,

  sync: (partial) => set(partial),

  reset: () => set(INITIAL_STATE),
}));
