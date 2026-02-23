import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { HealthController } from './controllers/health.controller';
import { MetricsController } from './controllers/metrics.controller';
import { VerificationController } from './controllers/verification.controller';
import { PersistenceModule } from './infrastructure/persistence/persistence.module';
import { BrowserLifecycleService } from './services/browser/browser-lifecycle.service';
import { ClaimService } from './services/claim.service';
import { LangfuseLifecycleService } from './services/langfuse-lifecycle.service';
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
  ],
  controllers: [HealthController, MetricsController, VerificationController],
  providers: [
    TokenService,
    TokenMetadataService,
    ClaimService,
    TwitterAgentService,
    VerificationService,
    VerificationPipelineService,
    BrowserLifecycleService,
    LangfuseLifecycleService,
  ],
})
export class AppModule {}
