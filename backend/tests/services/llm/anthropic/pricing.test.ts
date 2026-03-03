import { AnthropicUsage, computeCost, MODEL_PRICING } from '../../../../src/services/llm/anthropic/pricing';

// ====================================================================
// Anthropic pricing: computeCost() + MODEL_PRICING registry
//
// Tests the Anthropic-specific cost computation with all four token
// categories (input, output, cache write, cache read), zero-token
// edge cases, and error handling for unknown models.
// ====================================================================

describe('computeCost()', () => {
  /** Helper to build a usage object with just the fields computeCost() needs. */
  const makeUsage = (overrides: Partial<AnthropicUsage> = {}) =>
    ({
      input_tokens: 0,
      output_tokens: 0,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: null,
      ...overrides,
    }) as AnthropicUsage;

  // ── Sonnet model pricing ────────────────────────────────────────────

  describe('Sonnet model (claude-sonnet-4-5-20250929)', () => {
    const model = 'claude-sonnet-4-5-20250929';

    test('computes correct cost for basic input + output tokens', () => {
      // Sonnet: $3/MTok input, $15/MTok output
      // (1000 * 3 + 200 * 15) / 1_000_000 = 0.006
      expect(computeCost(model, makeUsage({ input_tokens: 1000, output_tokens: 200 }))).toBeCloseTo(0.006, 10);
    });

    test('includes cache creation tokens at 5-minute rate (1.25x input)', () => {
      // Sonnet 5m cache write: $3.75/MTok (1.25 × $3)
      // (500 * 3.75) / 1_000_000 = 0.001875
      expect(computeCost(model, makeUsage({ cache_creation_input_tokens: 500 }))).toBeCloseTo(0.001875, 10);
    });

    test('includes cache read tokens at 0.1x input rate', () => {
      // Sonnet cache read: $0.30/MTok (0.1 × $3)
      // (10_000 * 0.3) / 1_000_000 = 0.003
      expect(computeCost(model, makeUsage({ cache_read_input_tokens: 10_000 }))).toBeCloseTo(0.003, 10);
    });

    test('sums all four token categories correctly', () => {
      // input:       (1000  * 3)    / 1M = 0.003
      // output:      (200   * 15)   / 1M = 0.003
      // cache-write: (500   * 3.75) / 1M = 0.001875
      // cache-read:  (10000 * 0.3)  / 1M = 0.003
      // Total: 0.010875
      const usage = makeUsage({
        input_tokens: 1000,
        output_tokens: 200,
        cache_creation_input_tokens: 500,
        cache_read_input_tokens: 10_000,
      });
      expect(computeCost(model, usage)).toBeCloseTo(0.010875, 10);
    });
  });

  // ── Opus model pricing ──────────────────────────────────────────────

  describe('Opus model (claude-opus-4-6)', () => {
    const model = 'claude-opus-4-6';

    test('computes correct cost for basic input + output tokens', () => {
      // Opus 4.6: $5/MTok input, $25/MTok output
      // (1000 * 5 + 200 * 25) / 1_000_000 = 0.01
      expect(computeCost(model, makeUsage({ input_tokens: 1000, output_tokens: 200 }))).toBeCloseTo(0.01, 10);
    });

    test('includes cache creation tokens at 5-minute rate (1.25x input)', () => {
      // Opus 4.6 5m cache write: $6.25/MTok (1.25 × $5)
      // (1000 * 6.25) / 1_000_000 = 0.00625
      expect(computeCost(model, makeUsage({ cache_creation_input_tokens: 1000 }))).toBeCloseTo(0.00625, 10);
    });

    test('includes cache read tokens at 0.1x input rate', () => {
      // Opus 4.6 cache read: $0.50/MTok (0.1 × $5)
      // (2000 * 0.5) / 1_000_000 = 0.001
      expect(computeCost(model, makeUsage({ cache_read_input_tokens: 2000 }))).toBeCloseTo(0.001, 10);
    });
  });

  // ── Zero tokens ─────────────────────────────────────────────────────

  test('returns zero cost when all token counts are zero', () => {
    expect(computeCost('claude-sonnet-4-5-20250929', makeUsage())).toBe(0);
  });

  // ── Unknown model ───────────────────────────────────────────────────

  test('throws for unknown model ID', () => {
    expect(() => computeCost('gpt-4-turbo', makeUsage({ input_tokens: 100 }))).toThrow(
      'Unknown model for pricing: "gpt-4-turbo"',
    );
  });
});

// ====================================================================
// MODEL_PRICING registry sanity checks
// ====================================================================

describe('MODEL_PRICING', () => {
  test('all registered models have positive pricing values', () => {
    for (const [, pricing] of Object.entries(MODEL_PRICING)) {
      expect(pricing.inputCostPerMillion).toBeGreaterThan(0);
      expect(pricing.outputCostPerMillion).toBeGreaterThan(0);
      expect(pricing.cacheWrite5mCostPerMillion).toBeGreaterThan(0);
      expect(pricing.cacheWrite1hCostPerMillion).toBeGreaterThan(0);
      expect(pricing.cacheReadCostPerMillion).toBeGreaterThan(0);
    }
  });

  test('1-hour cache write rate is higher than 5-minute rate for all models', () => {
    for (const [, pricing] of Object.entries(MODEL_PRICING)) {
      expect(pricing.cacheWrite1hCostPerMillion).toBeGreaterThan(pricing.cacheWrite5mCostPerMillion);
    }
  });
});
