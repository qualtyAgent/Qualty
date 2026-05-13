import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { API_BASE_URL } from "../../../constants/api";
import { fetchMonitoredTokensPaginated, fetchMonitorStats } from "../api";
import {
  KNOWN_MONITOR_STATUSES,
  type MonitorFeedToken,
  type MonitorStats,
  type MonitorStatsPayload,
  type MonitorWsMessage,
} from "../types";

/**
 * Derives the WebSocket URL from the HTTP API base URL.
 * `http://localhost:3000/api/v1` → `ws://localhost:3000/api/v1/ws/monitor`
 */
const buildWsUrl = (): string => {
  const base = API_BASE_URL.replace(/^https:\/\//, "wss://").replace(/^http:\/\//, "ws://");
  return `${base}/ws/monitor`;
};

const MAX_BACKOFF_MS = 30_000;
const EMPTY_STATS: MonitorStats = { totalLaunched: 0, utilityDetected: 0, verifiedCount: 0, droppedCount: 0 };

/** Statuses that indicate a token has finished processing and should leave the live feed. */
const TERMINAL_STATUSES = new Set(["verification_complete", "no_claims", "failed", "trigger_failed", "service_error"]);

/** Return type of {@link useMonitorFeed}. */
export interface MonitorFeedResult {
  tokens: MonitorFeedToken[];
  setTokens: React.Dispatch<React.SetStateAction<MonitorFeedToken[]>>;
  isConnected: boolean;
  allTimeStats: MonitorStats;
  todayStats: MonitorStats;
  isLoading: boolean;
  /** True when the REST response had more tokens than the fetch limit. */
  isTruncated: boolean;
}

/**
 * Merges REST polling (TanStack Query) with live WebSocket updates for the
 * Qualty Monitor page. REST provides the baseline data every 30s; WebSocket
 * pushes real-time token and stats changes in between.
 */
export const useMonitorFeed = (): MonitorFeedResult => {
  const [tokens, setTokens] = useState<MonitorFeedToken[]>([]);
  const [isConnected, setIsConnected] = useState(false);
  const [allTimeStats, setAllTimeStats] = useState<MonitorStats>(EMPTY_STATS);
  const [todayStats, setTodayStats] = useState<MonitorStats>(EMPTY_STATS);

  // ── REST polling ────────────────────────────────────────────────────

  const { data: tokenData, isLoading } = useQuery({
    queryKey: ["monitor-tokens"],
    queryFn: () => fetchMonitoredTokensPaginated(0, 200, "monitoring,in_queue,verifying"),
    refetchInterval: 30_000,
  });

  const { data: statsData } = useQuery({
    queryKey: ["monitor-stats"],
    queryFn: fetchMonitorStats,
    refetchInterval: 30_000,
  });

  useEffect(() => {
    if (tokenData?.items) setTokens(tokenData.items);
  }, [tokenData]);

  useEffect(() => {
    if (statsData) {
      setAllTimeStats(statsData.allTime);
      setTodayStats(statsData.today);
    }
  }, [statsData]);

  // ── WebSocket ───────────────────────────────────────────────────────

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backoffRef = useRef(1000);
  const unmountedRef = useRef(false);

  const applySyncStats = useCallback((payload: MonitorStatsPayload) => {
    setAllTimeStats(payload.allTime);
    setTodayStats(payload.today);
  }, []);

  const handleMessage = useCallback(
    (event: MessageEvent) => {
      try {
        const message = JSON.parse(event.data as string) as MonitorWsMessage;

        if (message.type === "init") return;

        if (message.type === "token") {
          setTokens((prev) => (prev.some((t) => t.address === message.data.address) ? prev : [message.data, ...prev]));
        } else if (message.type === "status_change") {
          // Drop status values the FE doesn't recognise - keeps the badge from
          // silently mis-rendering if the backend ever publishes something
          // outside the union (e.g. an unreleased status hits a stale client).
          if (!KNOWN_MONITOR_STATUSES.has(message.status)) return;
          if (TERMINAL_STATUSES.has(message.status)) {
            setTokens((prev) => prev.filter((t) => t.address !== message.address));
          } else {
            setTokens((prev) =>
              prev.map((t) => (t.address === message.address ? { ...t, status: message.status } : t)),
            );
          }
        } else if (message.type === "token_update") {
          setTokens((prev) =>
            prev.map((t) =>
              t.address === message.address
                ? { ...t, marketCapSol: message.marketCapSol, marketCapUsd: message.marketCapUsd }
                : t,
            ),
          );
        } else if (message.type === "token_removed") {
          setTokens((prev) => prev.filter((t) => t.address !== message.address));
        } else if (message.type === "stats") {
          applySyncStats(message.data);
        }
      } catch {
        // Malformed JSON — ignore
      }
    },
    [applySyncStats],
  );

  const connect = useCallback(() => {
    /* v8 ignore next -- @preserve */
    if (unmountedRef.current) return;

    const url = buildWsUrl();
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      backoffRef.current = 1000;
      setIsConnected(true);
    };

    ws.onmessage = handleMessage;

    ws.onclose = () => {
      setIsConnected(false);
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
  }, [handleMessage]);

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

  const isTruncated = (tokenData?.total ?? 0) > 200;

  return { tokens, setTokens, isConnected, allTimeStats, todayStats, isLoading, isTruncated };
};
