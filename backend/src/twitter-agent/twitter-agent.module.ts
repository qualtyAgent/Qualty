import { Module } from '@nestjs/common';

import { LlmModule } from '../llm/llm.module';
import { SocialDataService } from './social-data.service';
import { TwitterAgentService } from './twitter-agent.service';

/**
 * Provides the Twitter agent pipeline: SocialData fetching + LLM claim extraction.
 *
 * Imports {@link LlmModule} for the Anthropic LLM service dependency.
 * Exports {@link TwitterAgentService} so consuming modules (e.g. ClaimService)
 * can inject it.
 */
@Module({
  imports: [LlmModule],
  providers: [SocialDataService, TwitterAgentService],
  exports: [TwitterAgentService],
})
export class TwitterAgentModule {}
