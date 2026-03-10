/**
 * Anthropic LLM service implementation.
 *
 * Wraps the Anthropic SDK and implements the provider-agnostic {@link LlmService}
 * contract. Handles:
 * - **Structured output** via `messages.parse()` + `zodOutputFormat()`
 * - **Retry** via the SDK's built-in exponential backoff (default 3, overridable per call)
 * - **Timeout** via the SDK's per-request `timeout` option
 * - **Cost computation** using Anthropic's pricing model (including cache write/read tokens)
 *
 * Returns `null` on any operational failure (timeout, API error, content
 * filtering, exhausted retries). The SDK retries transient errors internally,
 * so by the time `null` is returned, retries are exhausted.
 */

import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';

import { LlmService, LlmStructuredCallOptions, LlmStructuredResult, TokenUsage } from '../types';
import { computeCost } from './pricing';

/** Default max tokens when the caller doesn't specify one. Anthropic requires this field. */
const DEFAULT_MAX_TOKENS = 4096;

@Injectable()
export class AnthropicLlmService extends LlmService {
  private readonly client: Anthropic;
  private readonly logger = new Logger(AnthropicLlmService.name);

  constructor() {
    super();
    // The SDK reads ANTHROPIC_API_KEY from the environment automatically.
    // maxRetries controls how many times the SDK retries on 429 / 5xx
    // (with exponential backoff) before giving up.
    this.client = new Anthropic({ maxRetries: 3 });
  }

  /**
   * Calls the LLM with a Zod schema for guaranteed structured output.
   *
   * Returns `null` on any failure — the consumer checks the result
   * and decides how to proceed (log, skip, return null upstream, etc.).
   */
  async callStructured<T extends z.ZodType>(
    schema: T,
    options: LlmStructuredCallOptions,
    requestOptions?: { maxRetries?: number; timeout?: number },
  ): Promise<LlmStructuredResult<z.infer<T>> | null> {
    try {
      const response = await this.client.messages.parse(
        {
          model: options.model,
          max_tokens: options.maxTokens ?? DEFAULT_MAX_TOKENS,
          ...(typeof options.temperature === 'number' ? { temperature: options.temperature } : {}),
          system: options.system,
          messages: [{ role: 'user', content: options.userMessage }],
          output_config: { format: zodOutputFormat(schema) },
        },
        {
          ...(requestOptions?.maxRetries != null ? { maxRetries: requestOptions.maxRetries } : {}),
          ...(requestOptions?.timeout != null ? { timeout: requestOptions.timeout } : {}),
        },
      );

      // parsed_output is null when the model refuses (content filtering) or
      // returns no text blocks — treat as a failed call
      if (response.parsed_output === null) {
        this.logger.warn(`${options.model} returned no structured output (stop_reason: ${response.stop_reason})`);
        return null;
      }

      // Compute cost from the raw API usage (includes Anthropic-specific cache fields)
      const cost = computeCost(options.model, response.usage);

      // Map to provider-agnostic TokenUsage for consumers to log/display
      const usage: TokenUsage = {
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
        cachedInputTokens: response.usage.cache_read_input_tokens ?? 0,
      };

      return { data: response.parsed_output, cost, usage };
    } catch (err: any) {
      this.logger.error(`${options.model} call failed: ${err.message}`);
      return null;
    }
  }
}
