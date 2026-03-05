/**
 * Where the claimed feature lives — classified by the extraction LLM.
 * The LLM has full project context (bio + tweets) so it can correctly
 * classify features like "1v1 duel arena" as `game_server` when the
 * project is a Minecraft server, even if the claim text doesn't mention Minecraft.
 *
 * Default is `web` — used unless the feature clearly lives on another platform.
 */
export type ClaimPlatform =
  | 'web'
  | 'game_server'
  | 'discord_bot'
  | 'telegram_bot'
  | 'telegram_mini_app'
  | 'mobile_app'
  | 'desktop_app';

/**
 * A single claim extracted by the LLM from a project's tweets.
 * Pairs a short display label with a pass condition that tells the
 * browser agent exactly what to look for when verifying.
 */
export interface ExtractedClaim {
  /**
   * Factual assertion extracted by the LLM from the project's tweets.
   *
   * @example "Integrates with Raydium for token swaps"
   */
  claim: string;
  /**
   * Acceptance criteria for the browser agent — the observable
   * outcome that proves the claim true.
   *
   * @example "Pass if the site shows a working swap interface connected to Raydium"
   */
  passCondition: string;
  /**
   * Where the feature lives — classified by the extraction LLM at claim creation time.
   * Absent for claims extracted before this field existed (keyword heuristics are used instead).
   */
  platform?: ClaimPlatform;
}
