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

/** WebSocket message sent when a stale token is removed from the feed. */
export interface MonitorTokenRemovedMessage {
  type: "token_removed";
  address: string;
}

/** Union of all WebSocket messages the monitor can receive. */
export type MonitorWsMessage = MonitorInitMessage | MonitorTokenMessage | MonitorTokenRemovedMessage;
