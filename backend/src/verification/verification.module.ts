/**
 * @module verification/verification.module
 *
 * Feature module for verification run lifecycle and browser agent execution.
 * Registers the VerificationEntity with TypeORM and provides VerificationService
 * (run CRUD + browser agent orchestration) and VerificationProcessor (BullMQ worker).
 */
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ClaimModule } from '../claim';
import { MonitoredTokenEntity } from '../monitor/monitored-token.entity';
import { MonitoredTokenRepository } from '../monitor/monitored-token.repository';
import { VerificationEntity } from './verification.entity';
import { VerificationProcessor } from './verification.processor';
import { VerificationRepository } from './verification.repository';
import { VerificationService } from './verification.service';

// TODO: MonitoredTokenEntity is re-registered here to avoid a circular dep
// (MonitorModule → VerificationPipelineModule → VerificationModule → MonitorModule).
// Extract into a shared MonitorPersistenceModule when the daily stats entity lands.
@Module({
  imports: [TypeOrmModule.forFeature([VerificationEntity, MonitoredTokenEntity]), ClaimModule],
  providers: [VerificationRepository, VerificationService, MonitoredTokenRepository, VerificationProcessor],
  exports: [VerificationService],
})
export class VerificationModule {}
