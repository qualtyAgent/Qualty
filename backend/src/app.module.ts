import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { BrowserVerificationsController } from './controllers/browser-verifications.controller';
import { MetricsController } from './controllers/metrics.controller';
import { TokenCheckController } from './controllers/token-check.controller';
import { BrowserLifecycleService } from './services/browser/browser-lifecycle.service';
import { BrowserAgentService } from './services/browser-agent/browser-agent.service';
import { TokenCheckService } from './services/token-check.service';
import { TokenMetadataService } from './services/token-metadata.service';
import { TwitterAgentService } from './services/twitter-agent/twitter-agent.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.local', '.env'],
    }),
  ],
  controllers: [TokenCheckController, BrowserVerificationsController, MetricsController],
  providers: [
    TokenCheckService,
    TokenMetadataService,
    TwitterAgentService,
    BrowserAgentService,
    BrowserLifecycleService,
  ],
})
export class AppModule {}
