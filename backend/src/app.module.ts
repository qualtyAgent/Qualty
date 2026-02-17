import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { ClaimsController } from './controllers/claims.controller';
import { HealthController } from './controllers/health.controller';
import { MetricsController } from './controllers/metrics.controller';
import { VerificationsController } from './controllers/verifications.controller';
import { PersistenceModule } from './infrastructure/persistence/persistence.module';
import { BrowserLifecycleService } from './services/browser/browser-lifecycle.service';
import { ClaimsService } from './services/claims.service';
import { TokenMetadataService } from './services/token-metadata.service';
import { TwitterAgentService } from './services/twitter-agent/twitter-agent.service';
import { VerificationsService } from './services/verifications.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.local', '.env'],
    }),
    PersistenceModule,
  ],
  controllers: [ClaimsController, HealthController, MetricsController, VerificationsController],
  providers: [ClaimsService, TokenMetadataService, TwitterAgentService, VerificationsService, BrowserLifecycleService],
})
export class AppModule {}
