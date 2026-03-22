/**
 * @module verification/verification.module
 *
 * Feature module for verification run lifecycle and browser agent execution.
 * Provides VerificationService (run CRUD + browser agent orchestration)
 * and VerificationProcessor (BullMQ worker).
 */
import { Module } from '@nestjs/common';

import { ClaimModule } from '../claim';
import { MonitoredTokenRepository } from '../monitor/monitored-token.repository';
import { VerificationProcessor } from './verification.processor';
import { VerificationRepository } from './verification.repository';
import { VerificationService } from './verification.service';

// TODO: MonitoredTokenRepository is provided here to avoid a circular dep
// (MonitorModule → VerificationPipelineModule → VerificationModule → MonitorModule).
// Extract into a shared MonitorPersistenceModule when the dependency is cleaner.
@Module({
  imports: [ClaimModule],
  providers: [VerificationRepository, VerificationService, MonitoredTokenRepository, VerificationProcessor],
  exports: [VerificationService],
})
export class VerificationModule {}
