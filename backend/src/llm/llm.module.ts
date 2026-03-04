import { Module } from '@nestjs/common';

import { AnthropicLlmService } from './anthropic/anthropic-llm.service';
import { LlmService } from './types';

/**
 * Provides the LLM service for structured output calls and cost computation.
 *
 * Consumers inject {@link LlmService} (the abstract class) — this module
 * maps it to the concrete provider. Swap `useClass` to switch providers
 * (e.g. `OpenAiLlmService`) without changing any consumer code.
 */
@Module({
  providers: [{ provide: LlmService, useClass: AnthropicLlmService }],
  exports: [LlmService],
})
export class LlmModule {}
