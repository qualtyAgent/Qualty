/**
 * @module verification-pipeline/verification-pipeline.module
 *
 * Orchestrator module that coordinates the full verification pipeline
 * (stages 1–3). Owns the HTTP controller, the pipeline orchestrator service,
 * and the report image generator. Delegates domain logic to TokenModule,
 * ClaimModule, and VerificationModule.
 */
import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';

import { ClaimModule } from '../claim';
import { DiscordModule } from '../discord';
import { ValkeyModule } from '../infrastructure/valkey';
import { MonitorInfrastructureModule } from '../monitor-infrastructure';
import { QueueModule } from '../queue/queue.module';
import { SprinterModule } from '../sprinter';
import { TokenModule } from '../token';
import { TwitterAgentModule } from '../twitter-agent';
import { VerificationModule } from '../verification';
import { ReportImageService } from './report-image.service';
import { VerificationController } from './verification.controller';
import { VerificationPipelineService } from './verification-pipeline.service';

@Module({
  imports: [
    ThrottlerModule,
    TokenModule,
    ClaimModule,
    VerificationModule,
    QueueModule,
    ValkeyModule,
    TwitterAgentModule,
    SprinterModule,
    MonitorInfrastructureModule,
    DiscordModule,
  ],
  controllers: [VerificationController],
  providers: [VerificationPipelineService, ReportImageService],
  exports: [VerificationPipelineService],
})
export class VerificationPipelineModule {}
