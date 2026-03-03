import { z } from 'zod';

import { AnthropicLlmService } from '../../../src/services/llm';

// ====================================================================
// Mock the Anthropic SDK module.
//
// The service calls `new Anthropic({ maxRetries: 3 })` in its constructor,
// then uses `this.client.messages.parse()` for structured output.
// We replace the entire module with a factory that returns a mock client
// whose `messages.parse` is a jest.fn() we can control per test.
// ====================================================================

/** The mock parse function — exposed so each test can configure its behavior. */
const mockParse = jest.fn();

jest.mock('@anthropic-ai/sdk', () => {
  return {
    __esModule: true,
    default: class MockAnthropic {
      messages = { parse: mockParse };
    },
  };
});

// Mock zodOutputFormat — it's imported from a subpath of the SDK.
jest.mock('@anthropic-ai/sdk/helpers/zod', () => ({
  zodOutputFormat: (schema: unknown) => ({ type: 'json_schema', schema }),
}));

// ── Test schema ─────────────────────────────────────────────────────
const TestSchema = z.object({
  claims: z.array(z.object({ claim: z.string(), passCondition: z.string() })),
});

describe('AnthropicLlmService', () => {
  let service: AnthropicLlmService;

  beforeEach(() => {
    mockParse.mockReset();
    service = new AnthropicLlmService();
  });

  /** Reusable options for a basic LLM call. */
  const defaultOptions = {
    model: 'claude-sonnet-4-5-20250929',
    maxTokens: 2048,
    temperature: 0,
    system: 'You are a claim extractor.',
    userMessage: 'Bio: Test\n\nTweet 1: We have staking',
  };

  /** Builds a mock API response with overridable usage. */
  const mockResponse = (overrides: Record<string, unknown> = {}) => ({
    parsed_output: { claims: [{ claim: 'Staking', passCondition: 'Pass if staking page exists' }] },
    usage: {
      input_tokens: 500,
      output_tokens: 100,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: null,
    },
    ...overrides,
  });

  // ============================
  // callStructured()
  // ============================

  describe('callStructured()', () => {
    test('returns data, cost, and usage in a single result', async () => {
      mockParse.mockResolvedValue(mockResponse());

      const result = await service.callStructured(TestSchema, defaultOptions);

      expect(result).not.toBeNull();

      // Data — the parsed structured output
      expect(result!.data.claims).toHaveLength(1);
      expect(result!.data.claims[0].claim).toBe('Staking');

      // Cost — computed internally from Sonnet pricing
      // (500 * 3 + 100 * 15) / 1_000_000 = 0.003
      expect(result!.cost).toBeCloseTo(0.003, 10);

      // Usage — provider-agnostic token counts for logging
      expect(result!.usage).toEqual({
        inputTokens: 500,
        outputTokens: 100,
        cachedInputTokens: 0,
      });
    });

    test('maps cache_read_input_tokens to cachedInputTokens', async () => {
      mockParse.mockResolvedValue(
        mockResponse({
          usage: {
            input_tokens: 200,
            output_tokens: 50,
            cache_creation_input_tokens: 1000,
            cache_read_input_tokens: 3000,
          },
        }),
      );

      const result = await service.callStructured(TestSchema, defaultOptions);

      // cachedInputTokens should reflect cache reads (tokens served from cache)
      expect(result!.usage.cachedInputTokens).toBe(3000);
      // Cache writes are an internal billing detail — not in provider-agnostic usage
      expect(result!.usage).not.toHaveProperty('cacheCreationInputTokens');
    });

    test('includes cache write cost in the total cost', async () => {
      mockParse.mockResolvedValue(
        mockResponse({
          parsed_output: { claims: [] },
          usage: {
            input_tokens: 0,
            output_tokens: 0,
            cache_creation_input_tokens: 1000,
            cache_read_input_tokens: 0,
          },
        }),
      );

      const result = await service.callStructured(TestSchema, defaultOptions);

      // Sonnet cache write: (1000 * 3.75) / 1_000_000 = 0.00375
      expect(result!.cost).toBeCloseTo(0.00375, 10);
    });

    test('uses default maxTokens (4096) when not specified', async () => {
      mockParse.mockResolvedValue(mockResponse());

      const { maxTokens, ...optionsWithoutMaxTokens } = defaultOptions;
      await service.callStructured(TestSchema, optionsWithoutMaxTokens);

      const [params] = mockParse.mock.calls[0];
      expect(params.max_tokens).toBe(4096);
    });

    test('forwards model, temperature, system, and userMessage to the API', async () => {
      mockParse.mockResolvedValue(mockResponse());

      await service.callStructured(TestSchema, defaultOptions);

      const [params] = mockParse.mock.calls[0];
      expect(params.model).toBe('claude-sonnet-4-5-20250929');
      expect(params.max_tokens).toBe(2048);
      expect(params.temperature).toBe(0);
      expect(params.system).toBe('You are a claim extractor.');
      expect(params.messages).toEqual([{ role: 'user', content: defaultOptions.userMessage }]);
    });

    test('forwards per-request timeout and maxRetries overrides', async () => {
      mockParse.mockResolvedValue(mockResponse());

      await service.callStructured(TestSchema, defaultOptions, {
        timeout: 30_000,
        maxRetries: 5,
      });

      const [, requestOptions] = mockParse.mock.calls[0];
      expect(requestOptions.timeout).toBe(30_000);
      expect(requestOptions.maxRetries).toBe(5);
    });

    test('omits temperature from API params when not set', async () => {
      mockParse.mockResolvedValue(mockResponse());

      const { temperature, ...optionsWithoutTemp } = defaultOptions;
      await service.callStructured(TestSchema, optionsWithoutTemp);

      const [params] = mockParse.mock.calls[0];
      expect(params).not.toHaveProperty('temperature');
    });

    test('returns null when parsed_output is null (content filtering / refusal)', async () => {
      mockParse.mockResolvedValue(mockResponse({ parsed_output: null, stop_reason: 'end_turn' }));

      const result = await service.callStructured(TestSchema, defaultOptions);

      expect(result).toBeNull();
    });

    test('returns null on API error', async () => {
      mockParse.mockRejectedValue(new Error('Connection timeout'));

      const result = await service.callStructured(TestSchema, defaultOptions);

      expect(result).toBeNull();
    });
  });
});
