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
 * Connects to the Qualty Monitor WebSocket for live updates.
 *
 * The initial token list is loaded via REST (TanStack Query in the page).
 * This hook handles real-time updates: new tokens, mcap changes, verified,
 * and removal events. Writes to the Zustand store so components re-render.
 */
export const useMonitorWebSocket = (): void => {
  const sync = useMonitorStore((s) => s.sync);
  const syncStats = useMonitorStore((s) => s.syncStats);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backoffRef = useRef(1000);
  const unmountedRef = useRef(false);

  const handleMessage = useCallback(
    (event: MessageEvent) => {
      try {
        const message = JSON.parse(event.data as string) as MonitorWsMessage;

        if (message.type === "init") {
          // Lightweight — just confirms connection. REST handles the data.
          return;
        }

        // getState() reads outside React to avoid stale closure over tokens array
        const store = useMonitorStore.getState();

        if (message.type === "token") {
          if (store.tokens.some((t) => t.address === message.data.address)) return;
          sync({ tokens: [message.data, ...store.tokens] });
        } else if (message.type === "status_change") {
          sync({
            tokens: store.tokens.map((t) => (t.address === message.address ? { ...t, status: message.status } : t)),
          });
        } else if (message.type === "token_update") {
          sync({
            tokens: store.tokens.map((t) =>
              t.address === message.address
                ? { ...t, marketCapSol: message.marketCapSol, marketCapUsd: message.marketCapUsd }
                : t,
            ),
          });
        } else if (message.type === "token_removed") {
          sync({ tokens: store.tokens.filter((t) => t.address !== message.address) });
        } else if (message.type === "stats") {
          syncStats(message.data);
        }
      } catch {
        // Malformed JSON — ignore
      }
    },
    [sync, syncStats],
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
