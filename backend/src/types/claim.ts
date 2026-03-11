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
   * Optional so old claims without lanes (from DB or audit logs) still parse.
   * When absent, {@link classifyClaimTypes} falls back to keyword regex.
   */
  lanes: z.array(ClaimLaneSchema).min(1).optional(),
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
 * Post-processing normalization for LLM-provided lanes.
 * Enforces invariants the LLM might miss:
 *   1. `wallet-transact` implies `wallet-connect` — always include both
 *   2. Non-web platform implies `external-platform` lane
 *
 * Mutates the claim's `lanes` array in place for efficiency.
 * Only runs when `lanes` is present — old claims without lanes are untouched.
 */
export const normalizeLanes = (claim: ExtractedClaim): void => {
  if (!claim.lanes || claim.lanes.length === 0) return;

  // wallet-transact implies wallet-connect
  if (claim.lanes.includes('wallet-transact') && !claim.lanes.includes('wallet-connect')) {
    claim.lanes.push('wallet-connect');
  }

  // Non-web platform implies external-platform lane
  if (claim.platform !== ClaimPlatform.Web && !claim.lanes.includes('external-platform')) {
    claim.lanes.push('external-platform');
  }
};
