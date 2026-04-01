import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';

import { ClaimModule } from './claim';
import { AppLifecycleService } from './infrastructure/app-lifecycle.service';
import { HealthController, MetricsController } from './infrastructure/controllers';
import { DynamoDBModule } from './infrastructure/dynamodb';
import { LangfuseModule } from './infrastructure/langfuse';
import { PersistenceModule } from './infrastructure/persistence/persistence.module';
import { ValkeyModule } from './infrastructure/valkey/valkey.module';
import { LlmModule } from './llm';
import { MonitorApiModule } from './monitor-api';
import { PublicApiModule } from './public-api';
import { QueueModule } from './queue/queue.module';
import { SprinterModule } from './sprinter';
import { TokenModule } from './token';
import { TwitterAgentModule } from './twitter-agent';
import { VerificationModule } from './verification';
import { VerificationPipelineModule } from './verification-pipeline';

@Module({
  imports: [
    DynamoDBModule.forRoot(),
    LangfuseModule.forRoot(),
    PersistenceModule,
    ValkeyModule,
    QueueModule,
    LlmModule,
    TwitterAgentModule,
    TokenModule,
    ClaimModule,
    VerificationModule,
    VerificationPipelineModule,
    SprinterModule,
    PublicApiModule,
    MonitorApiModule,
    // Global rate-limit defaults (60 req/min). Only enforced on endpoints
    // that explicitly apply ThrottlerGuard via @UseGuards(ThrottlerGuard).
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 60 }]),
  ],
  controllers: [HealthController, MetricsController],
  providers: [AppLifecycleService],
})
export class AppModule {}
