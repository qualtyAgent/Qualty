import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';

import { HealthController } from './controllers/health.controller';
import { MetricsController } from './controllers/metrics.controller';
import { QueueController } from './controllers/queue.controller';
import { VerificationController } from './controllers/verification.controller';
import { DynamoDBModule } from './infrastructure/dynamodb';
import { PersistenceModule } from './infrastructure/persistence/persistence.module';
import { QueueModule } from './infrastructure/queue/queue.module';
import { VerificationProcessor } from './infrastructure/queue/verification.processor';
import { LearningModule } from './learning';
import { BrowserLifecycleService } from './services/browser/browser-lifecycle.service';
import { ClaimService } from './services/claim.service';
import { LangfuseLifecycleService } from './services/langfuse-lifecycle.service';
import { LlmModule } from './services/llm';
import { QueueService } from './services/queue.service';
import { QueueTimeEstimatorService } from './services/queue-time-estimator.service';
import { ReportImageService } from './services/report-image.service';
import { TokenService } from './services/token.service';
import { TokenMetadataService } from './services/token-metadata.service';
import { TwitterAgentModule } from './services/twitter-agent';
import { VerificationService } from './services/verification.service';
import { VerificationPipelineService } from './services/verification-pipeline.service';

@Module({
  imports: [
    DynamoDBModule.forRoot(),
    PersistenceModule,
    QueueModule,
    LlmModule,
    LearningModule,
    TwitterAgentModule,
    // Global rate-limit defaults (60 req/min). Only enforced on endpoints
    // that explicitly apply ThrottlerGuard via @UseGuards(ThrottlerGuard).
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 60 }]),
  ],
  controllers: [HealthController, MetricsController, QueueController, VerificationController],
  providers: [
    TokenService,
    TokenMetadataService,
    ClaimService,
    VerificationService,
    VerificationPipelineService,
    ReportImageService,
    QueueService,
    QueueTimeEstimatorService,
    VerificationProcessor,
    BrowserLifecycleService,
    LangfuseLifecycleService,
  ],
})
export class AppModule {}
