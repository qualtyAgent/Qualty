import { useCallback, useEffect, useRef } from "react";

import { API_BASE_URL } from "../../../constants/api";
import { useMonitorStore } from "../store";
import type { MonitorWsMessage } from "../types";

/**
 * Derives the WebSocket URL from the HTTP API base URL.
 * `http://localhost:3000/api/v1` → `ws://localhost:3000/api/v1/ws/monitor`
 */
const buildWsUrl = (): string => {
  const base = API_BASE_URL.replace(/^https:\/\//, "wss://").replace(/^http:\/\//, "ws://");
  return `${base}/ws/monitor`;
};

const MAX_BACKOFF_MS = 30_000;

/**
 * Connects to the Qualty Monitor WebSocket feed and writes to the Zustand store.
 *
 * Returns `void` — components read state from `useMonitorStore` selectors.
 * Auto-reconnects with exponential backoff (1s → 30s cap) on disconnect.
 */
export const useMonitorFeed = (): void => {
  const sync = useMonitorStore((s) => s.sync);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backoffRef = useRef(1000);
  const unmountedRef = useRef(false);

  const handleMessage = useCallback(
    (event: MessageEvent) => {
      try {
        const message = JSON.parse(event.data as string) as MonitorWsMessage;

        if (message.type === "init") {
          sync({ tokens: message.tokens });
        } else if (message.type === "token") {
          // getState() reads outside React to avoid stale closure over tokens array
          const store = useMonitorStore.getState();
          if (store.tokens.some((t) => t.address === message.data.address)) return;
          sync({ tokens: [message.data, ...store.tokens] });
        } else if (message.type === "token_verified") {
          const store = useMonitorStore.getState();
          sync({
            tokens: store.tokens.map((t) => (t.address === message.address ? { ...t, verified: true } : t)),
          });
        } else if (message.type === "token_update") {
          const store = useMonitorStore.getState();
          sync({
            tokens: store.tokens.map((t) =>
              t.address === message.address
                ? { ...t, marketCapSol: message.marketCapSol, marketCapUsd: message.marketCapUsd }
                : t,
            ),
          });
        } else if (message.type === "token_removed") {
          const store = useMonitorStore.getState();
          sync({ tokens: store.tokens.filter((t) => t.address !== message.address) });
        }
      } catch {
        // Malformed JSON — ignore
      }
    },
    [sync],
  );

  const connect = useCallback(() => {
    if (unmountedRef.current) return;

    const url = buildWsUrl();
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      backoffRef.current = 1000;
      sync({ isConnected: true });
    };

    ws.onmessage = handleMessage;

    ws.onclose = () => {
      sync({ isConnected: false });
      wsRef.current = null;

      if (unmountedRef.current) return;

      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        connect();
      }, backoffRef.current);

      backoffRef.current = Math.min(backoffRef.current * 2, MAX_BACKOFF_MS);
    };

    ws.onerror = () => {
      // close event fires after error — reconnection handled there
    };
  }, [handleMessage, sync]);

  useEffect(() => {
    unmountedRef.current = false;
    connect();

    return () => {
      unmountedRef.current = true;

      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }

      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [connect]);
};
