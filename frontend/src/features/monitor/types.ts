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
  /** Full website URL — always present because the monitor filter guarantees it. */
  websiteUrl: string;
  /** ISO timestamp of when this token was detected by the monitor. */
  detectedAt: string;
  /** Live market cap in SOL — updated by `token_update` messages. */
  marketCapSol?: number;
  /** Live market cap in USD — updated by `token_update` messages. */
  marketCapUsd?: number;
  /** Whether this token crossed the mcap threshold. */
  verified?: boolean;
}

/** WebSocket message sent on initial connection. */
export interface MonitorInitMessage {
  type: "init";
  tokens: MonitorFeedToken[];
}

/** WebSocket message sent when a new token passes the filter. */
export interface MonitorTokenMessage {
  type: "token";
  data: MonitorFeedToken;
}

/** WebSocket message sent when a token crosses the mcap threshold. */
export interface MonitorTokenVerifiedMessage {
  type: "token_verified";
  address: string;
}

/** WebSocket message sent with live market cap updates. */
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

/** Union of all WebSocket messages the monitor can receive. */
export type MonitorWsMessage =
  | MonitorInitMessage
  | MonitorTokenMessage
  | MonitorTokenVerifiedMessage
  | MonitorTokenUpdateMessage
  | MonitorTokenRemovedMessage;
