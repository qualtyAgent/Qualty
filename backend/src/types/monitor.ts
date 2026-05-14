/**
 * Types for the Qualty Monitor — live pump.fun utility token feed.
 *
 * Shared between monitor services and the WebSocket gateway.
 */

import { z } from 'zod';

import { MonitoredTokenStatus } from './monitor-status';

/** Valkey Pub/Sub channel for broadcasting monitor events to all replicas. */
export const MONITOR_BROADCAST_CHANNEL = 'monitor:broadcast';

/** Zod schema for pump.fun IPFS token metadata (set at token creation time). */
export const IpfsTokenMetadataSchema = z.object({
  name: z.string().default(''),
  symbol: z.string().default(''),
  twitter: z.string().default(''),
  website: z.string().default(''),
  image: z.string().nullable().default(null),
});

export type IpfsTokenMetadata = z.output<typeof IpfsTokenMetadataSchema>;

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

// ── Stats ─────────────────────────────────────────────────────────────

/** Cumulative counters for the monitor. Stored in Valkey as two hashes (all-time + today). */
export interface MonitorStats {
  /** Total PumpPortal events received — includes tokens that fail IPFS fetch or filter. */
  totalLaunched: number;
  /** Tokens that passed the filter (twitter + custom website). */
  utilityDetected: number;
  /** Tokens that crossed the mcap threshold and entered verification. */
  verifiedCount: number;
  /** Stale tokens removed from the watchlist (no trades within TTL). */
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
  status: MonitoredTokenStatus;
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
