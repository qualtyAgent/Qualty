import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';

import { ClaimModule } from './claim';
import { HealthController, MetricsController } from './infrastructure/controllers';
import { DynamoDBModule } from './infrastructure/dynamodb';
import { PersistenceModule } from './infrastructure/persistence/persistence.module';
import { LearningModule } from './learning';
import { LlmModule } from './llm';
import { QueueModule } from './queue/queue.module';
import { BrowserLifecycleService } from './services/browser/browser-lifecycle.service';
import { LangfuseLifecycleService } from './services/langfuse-lifecycle.service';
import { SprinterModule } from './sprinter';
import { TokenModule } from './token';
import { TwitterAgentModule } from './twitter-agent';
import { VerificationModule } from './verification';
import { VerificationPipelineModule } from './verification-pipeline';

@Module({
  imports: [
    DynamoDBModule.forRoot(),
    PersistenceModule,
    QueueModule,
    LlmModule,
    LearningModule,
    TwitterAgentModule,
    TokenModule,
    ClaimModule,
    VerificationModule,
    VerificationPipelineModule,
    SprinterModule,
    // Global rate-limit defaults (60 req/min). Only enforced on endpoints
    // that explicitly apply ThrottlerGuard via @UseGuards(ThrottlerGuard).
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 60 }]),
  ],
  controllers: [HealthController, MetricsController],
  providers: [BrowserLifecycleService, LangfuseLifecycleService],
})
export class AppModule {}
