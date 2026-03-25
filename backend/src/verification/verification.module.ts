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
import { MonitorPersistenceModule } from '../monitor-persistence';
import { VerificationProcessor } from './verification.processor';
import { VerificationRepository } from './verification.repository';
import { VerificationService } from './verification.service';

@Module({
  imports: [ClaimModule, DiscordModule, MonitorPersistenceModule, ValkeyModule],
  providers: [VerificationRepository, VerificationService, VerificationProcessor],
  exports: [VerificationService],
})
export class VerificationModule {}
