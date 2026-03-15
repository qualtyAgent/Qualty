import { z } from 'zod';

/**
 * Where a claimed feature lives — classified by the extraction LLM.
 * Default is `Web` — used unless the feature clearly lives on another platform.
 */
export enum ClaimPlatform {
  Web = 'web',
  GameServer = 'game_server',
  DiscordBot = 'discord_bot',
  TelegramBot = 'telegram_bot',
  TelegramMiniApp = 'telegram_mini_app',
  MobileApp = 'mobile_app',
  DesktopApp = 'desktop_app',
  BrowserExtension = 'browser_extension',
  ThirdPartyIntegration = 'third_party_integration',
}

/**
 * All possible claim execution lanes — single source of truth.
 * Used by the LLM extraction schema and the browser agent's `ClaimType`.
 *
 * - `api` — HTTP endpoints, APIs, tokens, headers
 * - `ui` — interactive UI workflows (forms, buttons, pages)
 * - `realtime` — live/streaming data (WebSocket, SSE, feeds)
 * - `wallet-connect` — read-only wallet interaction (no on-chain writes)
 * - `wallet-transact` — on-chain writes requiring a funded wallet (implies `wallet-connect`)
 * - `external-platform` — feature lives on a non-web platform (game server, Discord bot, mobile app)
 */
export const CLAIM_LANES = ['api', 'ui', 'realtime', 'wallet-connect', 'wallet-transact', 'external-platform'] as const;

/** A single lane value from {@link CLAIM_LANES}. */
export type ClaimLane = (typeof CLAIM_LANES)[number];

/** Zod schema for a single lane value — derived from {@link CLAIM_LANES}. */
export const ClaimLaneSchema = z.enum(CLAIM_LANES);

/**
 * Zod schema for a single extracted claim — the single source of truth.
 * The TypeScript type `ExtractedClaim` is derived from this via `z.infer`.
 * Also used by `ClaimExtractionResponseSchema` in the twitter agent.
 */
export const ExtractedClaimSchema = z.object({
  /** @example "Integrates with Raydium for token swaps" */
  claim: z.string(),
  /** @example "Pass if the site shows a working swap interface connected to Raydium" */
  passCondition: z.string(),
  /** Where the feature lives — classified by the extraction LLM at claim creation time. */
  platform: z.enum(ClaimPlatform),
  /**
   * Execution lanes classified by the extraction LLM — tells the browser agent
   * what kind of verification this claim needs (UI interaction, wallet, API, etc.).
   * Defaults to `['ui']` when the LLM doesn't provide lanes (e.g. old claims
   * parsed from DB or audit logs).
   */
  lanes: z.array(ClaimLaneSchema).min(1).default(['ui']),
});

/**
 * A single claim extracted by the LLM from a project's tweets.
 * Pairs a short display label with a pass condition that tells the
 * browser agent exactly what to look for when verifying.
 *
 * Derived from {@link ExtractedClaimSchema} — edit the schema to change this type.
 */
export type ExtractedClaim = z.infer<typeof ExtractedClaimSchema>;

/**
 * Pure normalization for LLM-provided lanes.
 * Enforces invariants the LLM might miss:
 *   1. `wallet-transact` implies `wallet-connect` — always include both
 *   2. Non-web platform implies `external-platform` lane
 *
 * @example
 * normalizeLanes(['wallet-transact'], ClaimPlatform.Web)
 * // → ['wallet-transact', 'wallet-connect']
 *
 * @example
 * normalizeLanes(['api'], ClaimPlatform.DiscordBot)
 * // → ['api', 'external-platform']
 */
export const normalizeLanes = (lanes: ClaimLane[], platform: ClaimPlatform): ClaimLane[] => {
  const result = [...lanes];

  // wallet-transact implies wallet-connect
  if (result.includes('wallet-transact') && !result.includes('wallet-connect')) {
    result.push('wallet-connect');
  }

  // Non-web platform implies external-platform lane
  if (platform !== ClaimPlatform.Web && !result.includes('external-platform')) {
    result.push('external-platform');
  }

  return result;
};
