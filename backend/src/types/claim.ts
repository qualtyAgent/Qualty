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
});

/**
 * A single claim extracted by the LLM from a project's tweets.
 * Pairs a short display label with a pass condition that tells the
 * browser agent exactly what to look for when verifying.
 *
 * Derived from {@link ExtractedClaimSchema} — edit the schema to change this type.
 */
export type ExtractedClaim = z.infer<typeof ExtractedClaimSchema>;
