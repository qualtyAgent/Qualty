/** Monitor token status values matching the backend enum. */
export type MonitoredTokenStatus =
  | "monitoring"
  | "in_queue"
  | "verifying"
  | "verification_complete"
  | "no_claims"
  | "failed"
  | "trigger_failed"
  | "service_error";

/**
 * Set of all known monitor statuses, used to drop unknown values from WebSocket
 * `status_change` pushes in {@link useMonitorFeed}.
 *
 * Note: this guard is NOT applied to the REST `GET /api/v1/monitor/tokens` path.
 * If a future backend deploy adds a new status before the frontend is updated,
 * a stale client doing an initial REST fetch will receive rows with the unknown
 * status. `TokenStatusBadge` falls back to the "Monitoring" config in that case
 * (see its `STATUS_CONFIG[status] ?? STATUS_CONFIG.monitoring` line), so the
 * row renders with a misleading badge but does not crash. Worth tightening if
 * we ever add a status whose meaning materially changes how the row should be
 * treated (e.g. archived/hidden).
 */
export const KNOWN_MONITOR_STATUSES: ReadonlySet<MonitoredTokenStatus> = new Set([
  "monitoring",
  "in_queue",
  "verifying",
  "verification_complete",
  "no_claims",
  "failed",
  "trigger_failed",
  "service_error",
]);

/**
 * Returns `true` for statuses where the operator can re-run the verification pipeline.
 * Mirrors the backend's `MonitorApiService.retryFailedToken` accept-list - keep them in sync.
 */
export const isRetryableStatus = (status: MonitoredTokenStatus): boolean =>
  status === "failed" || status === "trigger_failed" || status === "service_error";

/** A single token entry in the Qualty Monitor live feed. */
export interface MonitorFeedToken {
  /** Solana token contract address. */
  address: string;
  /** Token ticker symbol (e.g. "BONK"). */
  symbol: string;
  /** Human-readable token name. */
  name: string;
  /** URL to the token's image/logo. Null when unavailable. */
  image: string | null;
  /** Full X/Twitter URL. Null when the token has no linked X account. */
  twitterUrl: string | null;
  /** X/Twitter handle without the @ prefix. Null for community links or missing X. */
  twitterHandle: string | null;
  /** Full website URL. Null when unavailable. */
  websiteUrl: string | null;
  /** ISO timestamp of when this token was detected by the monitor. */
  detectedAt: string;
  /** Current monitoring status. */
  status: MonitoredTokenStatus;
  /** Live market cap in SOL — updated by `token_update` WS messages. */
  marketCapSol?: number;
  /** Live market cap in USD — updated by `token_update` WS messages. */
  marketCapUsd?: number;
}

// ── Stats ─────────────────────────────────────────────────────────────

/** Cumulative counters for the monitor. */
export interface MonitorStats {
  totalLaunched: number;
  utilityDetected: number;
  verifiedCount: number;
  droppedCount: number;
}

/** Combined stats payload — all-time + today. */
export interface MonitorStatsPayload {
  allTime: MonitorStats;
  today: MonitorStats;
}

// ── WebSocket messages (live updates only — initial load is REST) ────

/** Lightweight init message — signals the WS connection is ready. */
export interface MonitorInitMessage {
  type: "init";
}

/** WebSocket message sent when a new token passes the filter. */
export interface MonitorTokenMessage {
  type: "token";
  data: MonitorFeedToken;
}

/** WebSocket message sent when a token's monitoring status changes. */
export interface MonitorStatusChangeMessage {
  type: "status_change";
  address: string;
  status: MonitoredTokenStatus;
}

/** WebSocket message sent when a token's live market cap updates. */
export interface MonitorTokenUpdateMessage {
  type: "token_update";
  address: string;
  marketCapSol: number;
  marketCapUsd?: number;
}

/** WebSocket message sent when a stale token is removed from the feed. */
export interface MonitorTokenRemovedMessage {
  type: "token_removed";
  address: string;
}

/** WebSocket message with updated stats. */
export interface MonitorStatsMessage {
  type: "stats";
  data: MonitorStatsPayload;
}

/** Union of all WebSocket messages the monitor can receive. */
export type MonitorWsMessage =
  | MonitorInitMessage
  | MonitorTokenMessage
  | MonitorStatusChangeMessage
  | MonitorTokenUpdateMessage
  | MonitorTokenRemovedMessage
  | MonitorStatsMessage;
