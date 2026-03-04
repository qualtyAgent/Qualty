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
import { LearningModule } from '../learning';
import { VerificationEntity } from './verification.entity';
import { VerificationProcessor } from './verification.processor';
import { VerificationRepository } from './verification.repository';
import { VerificationService } from './verification.service';

@Module({
  imports: [TypeOrmModule.forFeature([VerificationEntity]), ClaimModule, LearningModule],
  providers: [VerificationRepository, VerificationService, VerificationProcessor],
  exports: [VerificationService],
})
export class VerificationModule {}
