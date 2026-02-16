import { Module } from '@nestjs/common';

import { BrowserVerificationsController } from './controllers/browser-verifications.controller';
import { TokenCheckController } from './controllers/token-check.controller';
import { BrowserAgentService } from './services/browser-agent/browser-agent.service';
import { BrowserLifecycleService } from './services/browser/browser-lifecycle.service';
import { TokenCheckService } from './services/token-check.service';
import { TokenMetadataService } from './services/token-metadata.service';
import { TwitterAgentService } from './services/twitter-agent/twitter-agent.service';

@Module({
  controllers: [TokenCheckController, BrowserVerificationsController],
  providers: [
    TokenCheckService,
    TokenMetadataService,
    TwitterAgentService,
    BrowserAgentService,
    BrowserLifecycleService,
  ],
})
export class AppModule {}
