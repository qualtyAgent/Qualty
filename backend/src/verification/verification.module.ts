/**
 * @module verification/verification.module
 *
 * Feature module for verification run lifecycle and browser agent execution.
 * Provides VerificationService (run CRUD + browser agent orchestration)
 * and VerificationProcessor (BullMQ worker).
 */
import { Module } from '@nestjs/common';

import { ClaimModule } from '../claim';
import { DiscordModule } from '../discord';
import { ValkeyModule } from '../infrastructure/valkey/valkey.module';
import { MonitorInfrastructureModule } from '../monitor-infrastructure';
import { SprinterModule } from '../sprinter';
import { VerificationProcessor } from './verification.processor';
import { VerificationRepository } from './verification.repository';
import { VerificationService } from './verification.service';

@Module({
  imports: [ClaimModule, DiscordModule, MonitorInfrastructureModule, ValkeyModule, SprinterModule],
  providers: [VerificationRepository, VerificationService, VerificationProcessor],
  exports: [VerificationService],
})
export class VerificationModule {}
