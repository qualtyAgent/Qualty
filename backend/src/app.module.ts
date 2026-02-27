import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';

import { HealthController } from './controllers/health.controller';
import { MetricsController } from './controllers/metrics.controller';
import { QueueController } from './controllers/queue.controller';
import { VerificationController } from './controllers/verification.controller';
import { PersistenceModule } from './infrastructure/persistence/persistence.module';
import { QueueModule } from './infrastructure/queue/queue.module';
import { VerificationProcessor } from './infrastructure/queue/verification.processor';
import { BrowserLifecycleService } from './services/browser/browser-lifecycle.service';
import { ClaimService } from './services/claim.service';
import { LangfuseLifecycleService } from './services/langfuse-lifecycle.service';
import { QueueService } from './services/queue.service';
import { QueueTimeEstimatorService } from './services/queue-time-estimator.service';
import { ReportImageService } from './services/report-image.service';
import { TokenService } from './services/token.service';
import { TokenMetadataService } from './services/token-metadata.service';
import { TwitterAgentService } from './services/twitter-agent/twitter-agent.service';
import { VerificationService } from './services/verification.service';
import { VerificationPipelineService } from './services/verification-pipeline.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.local', '.env'],
    }),
    PersistenceModule,
    QueueModule,
    // Global rate-limit defaults (60 req/min). Only enforced on endpoints
    // that explicitly apply ThrottlerGuard via @UseGuards(ThrottlerGuard).
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 60 }]),
  ],
  controllers: [HealthController, MetricsController, QueueController, VerificationController],
  providers: [
    TokenService,
    TokenMetadataService,
    ClaimService,
    TwitterAgentService,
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
