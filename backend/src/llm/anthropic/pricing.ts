/**
 * Anthropic model pricing registry.
 *
 * Anthropic-specific: model IDs, per-token rates, and cost computation
 * that understands Anthropic's cache write/read token categories.
 *
 * Other providers (OpenAI, etc.) would have their own pricing module
 * with different rate structures and cache models.
 *
 * The {@link MODEL_PRICING} block is auto-synced weekly from Langfuse's
 * `default-model-prices.json` by `scripts/regen-pricing.mjs` (run via the
 * `Sync pricing` GitHub workflow). Don't edit the values inside the markers
 * by hand - they'll be overwritten on next sync. To add or remove a model,
 * edit the `MODELS` allowlist in `scripts/regen-pricing.mjs`.
 *
 * Cache pricing multipliers (applied to base input cost):
 * - 5-minute cache writes: 1.25× (default TTL)
 * - 1-hour cache writes: 2×
 * - Cache reads (hits & refreshes): 0.1× (same for both TTLs)
 */

import type { Usage } from '@anthropic-ai/sdk/resources/messages/messages';

// ── Types ────────────────────────────────────────────────────────────

/** Re-export the SDK's Usage type for convenience. */
export type AnthropicUsage = Usage;

/**
 * Per-model pricing rates in USD per million tokens.
 *
 * Anthropic-specific — includes both 5-minute and 1-hour cache write rates
 * plus cache read rates. No SDK equivalent exists for pricing data.
 */
export interface AnthropicModelPricing {
  /** Base input token cost per million tokens (USD). */
  inputCostPerMillion: number;
  /** Output token cost per million tokens (USD). */
  outputCostPerMillion: number;
  /** 5-minute TTL cache write cost per million tokens (1.25× input). */
  cacheWrite5mCostPerMillion: number;
  /** 1-hour TTL cache write cost per million tokens (2× input). */
  cacheWrite1hCostPerMillion: number;
  /** Cache read cost per million tokens (0.1× input, same for both TTLs). */
  cacheReadCostPerMillion: number;
}

// ── Registry ─────────────────────────────────────────────────────────

/** Number of tokens per pricing unit. Rates are "per million tokens". */
const TOKENS_PER_UNIT = 1_000_000;

/**
 * Pricing lookup keyed by the model ID string passed to the Anthropic API.
 *
 * `computeCost()` throws for unknown model IDs so missing entries are
 * caught at development time, not silently under-charged.
 */
// MODEL_PRICING:start (auto-generated - do not edit by hand)
export const MODEL_PRICING: Record<string, AnthropicModelPricing> = {
  'claude-opus-4-6': {
    inputCostPerMillion: 5,
    outputCostPerMillion: 25,
    cacheWrite5mCostPerMillion: 6.25,
    cacheWrite1hCostPerMillion: 10,
    cacheReadCostPerMillion: 0.5,
  },
  'claude-sonnet-4-6': {
    inputCostPerMillion: 3,
    outputCostPerMillion: 15,
    cacheWrite5mCostPerMillion: 3.75,
    cacheWrite1hCostPerMillion: 6,
    cacheReadCostPerMillion: 0.3,
  },
  'claude-sonnet-4-5-20250929': {
    inputCostPerMillion: 3,
    outputCostPerMillion: 15,
    cacheWrite5mCostPerMillion: 3.75,
    cacheWrite1hCostPerMillion: 6,
    cacheReadCostPerMillion: 0.3,
  },
};
// MODEL_PRICING:end

// ── Cost computation ─────────────────────────────────────────────────

/**
 * Computes the USD cost for an Anthropic API call from the raw response usage.
 *
 * Handles four token categories:
 * - `input_tokens`: uncached input at base rate
 * - `output_tokens`: generated tokens at output rate
 * - `cache_creation_input_tokens`: written to cache at 5-minute TTL rate (1.25×)
 * - `cache_read_input_tokens`: read from cache at 0.1× rate
 *
 * All arithmetic multiplies tokens × rate first, then divides once
 * at the end to minimize floating-point rounding.
 *
 * @throws {Error} If the model ID is not in {@link MODEL_PRICING}.
 */
export const computeCost = (model: string, rawUsage: AnthropicUsage): number => {
  const pricing = MODEL_PRICING[model];
  if (!pricing) throw new Error(`Unknown model for pricing: "${model}". Add it to MODEL_PRICING in pricing.ts.`);

  const rawCost =
    rawUsage.input_tokens * pricing.inputCostPerMillion +
    rawUsage.output_tokens * pricing.outputCostPerMillion +
    (rawUsage.cache_creation_input_tokens ?? 0) * pricing.cacheWrite5mCostPerMillion +
    (rawUsage.cache_read_input_tokens ?? 0) * pricing.cacheReadCostPerMillion;

  return rawCost / TOKENS_PER_UNIT;
};
