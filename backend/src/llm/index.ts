export { LlmModule } from './llm.module';
export { AnthropicLlmService } from './anthropic/anthropic-llm.service';

// Anthropic-specific pricing — exported for browser-agent which computes costs independently
export { MODEL_PRICING } from './anthropic/pricing';
export type { AnthropicModelPricing } from './anthropic/pricing';

// Provider-agnostic (LlmService is an abstract class — works as both a type and a NestJS DI token)
export { LlmService } from './types';
export type { TokenUsage, LlmStructuredCallOptions, LlmStructuredResult } from './types';
