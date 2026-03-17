/**
 * Types for the Qualty Monitor — live pump.fun utility token feed.
 *
 * Shared between monitor services and the WebSocket gateway.
 */

/** A single token entry in the Qualty Monitor live feed. */
export interface MonitorFeedToken {
  /** Solana token contract address (mint). */
  address: string;
  /** Token ticker symbol (e.g. "MYTOKEN"). */
  symbol: string;
  /** Human-readable token name. */
  name: string;
  /** URL to the token's image/logo from IPFS metadata. Null when unavailable. */
  image: string | null;
  /** Full X/Twitter URL. Null when the token has no linked X account. */
  twitterUrl: string | null;
  /** X/Twitter handle without the @ prefix. Null for community links or missing X. */
  twitterHandle: string | null;
  /** Full website URL — always present because the filter guarantees it. */
  websiteUrl: string;
  /** ISO timestamp of when this token was detected by the monitor. */
  detectedAt: string;
  /** Market cap in SOL — updated by trade events. */
  marketCapSol?: number;
  /** Market cap in USD (SOL × price) — updated by trade events. */
  marketCapUsd?: number;
  /** Whether this token crossed the mcap threshold and was verified. */
  verified?: boolean;
}

/**
 * Raw event received from the PumpPortal WebSocket.
 * Only the fields we care about — PumpPortal sends more.
 */
export interface PumpPortalEvent {
  /** Solana mint address of the newly created token. */
  mint: string;
  /** IPFS or HTTP URI pointing to the token's metadata JSON. */
  uri: string;
  /** Token name from PumpPortal (may differ from IPFS metadata). */
  name: string;
  /** Token symbol from PumpPortal (may differ from IPFS metadata). */
  symbol: string;
  /** Initial market cap in SOL from the creation event. Null when missing. */
  marketCapSol: number | null;
}

/**
 * Parsed IPFS metadata for a pump.fun token.
 * Only the fields relevant to the monitor filter.
 */
export interface IpfsTokenMetadata {
  /** Token name from metadata. */
  name: string;
  /** Token symbol from metadata. */
  symbol: string;
  /** Twitter handle or URL from metadata. Empty string when not set. */
  twitter: string;
  /** Website URL from metadata. Empty string when not set. */
  website: string;
  /** Token image URL from metadata. Null when not set. */
  image: string | null;
}

/**
 * A single trade event parsed from PumpPortal's WebSocket stream.
 * Only `mint` is guaranteed — everything else is best-effort.
 */
export interface ParsedTradeEvent {
  /** Solana mint address of the traded token. */
  mint: string;
  /** SOL amount involved in the trade. Null when the field is missing or unparseable. */
  solAmount: number | null;
  /** Number of tokens traded. Null when unavailable. */
  tokenAmount: number | null;
  /** Market cap in SOL at the time of the trade. Null when unavailable. */
  marketCapSol: number | null;
  /** Whether this was a buy (true) or sell (false). Null when unavailable. */
  isBuy: boolean | null;
}

// ── Stats ─────────────────────────────────────────────────────────────

/** Cumulative counters for the monitor. Stored in Valkey as two hashes (all-time + today). */
export interface MonitorStats {
  totalLaunched: number;
  utilityDetected: number;
  verifiedCount: number;
  droppedCount: number;
}

/** Combined stats payload sent to the frontend. */
export interface MonitorStatsPayload {
  allTime: MonitorStats;
  today: MonitorStats;
}

// ── WebSocket messages ────────────────────────────────────────────────

/** WebSocket message sent on initial connection — ring buffer snapshot. */
export interface MonitorInitMessage {
  type: 'init';
  tokens: MonitorFeedToken[];
}

/** WebSocket message sent when a new token passes the filter. */
export interface MonitorTokenMessage {
  type: 'token';
  data: MonitorFeedToken;
}

/** WebSocket message sent when a token's monitor status changes. */
export interface MonitorStatusChangeMessage {
  type: 'status_change';
  address: string;
  status: string;
}

/** WebSocket message sent with live market cap updates for watched tokens. */
export interface MonitorTokenUpdateMessage {
  type: 'token_update';
  address: string;
  marketCapSol: number;
  marketCapUsd?: number;
}

/** WebSocket message sent when a stale token is removed from the feed. */
export interface MonitorTokenRemovedMessage {
  type: 'token_removed';
  address: string;
}

/** WebSocket message with updated stats (all-time + today). */
export interface MonitorStatsMessage {
  type: 'stats';
  data: MonitorStatsPayload;
}

/** Union of all WebSocket messages the monitor gateway can send. */
export type MonitorWsMessage =
  | MonitorInitMessage
  | MonitorTokenMessage
  | MonitorStatusChangeMessage
  | MonitorTokenUpdateMessage
  | MonitorTokenRemovedMessage
  | MonitorStatsMessage;
