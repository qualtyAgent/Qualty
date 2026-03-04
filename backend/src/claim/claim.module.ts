/**
 * @module claim/claim.module
 *
 * Feature module for claim extraction and verdict persistence. Registers
 * ClaimEntity and ClaimVerdictEntity with TypeORM and provides ClaimService
 * as the public API for other modules.
 */
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { TwitterAgentModule } from '../twitter-agent';
import { ClaimEntity } from './claim.entity';
import { ClaimRepository } from './claim.repository';
import { ClaimService } from './claim.service';
import { ClaimVerdictEntity } from './claim-verdict.entity';
import { ClaimVerdictRepository } from './claim-verdict.repository';

@Module({
  imports: [TypeOrmModule.forFeature([ClaimEntity, ClaimVerdictEntity]), TwitterAgentModule],
  providers: [ClaimRepository, ClaimVerdictRepository, ClaimService],
  exports: [ClaimService],
})
export class ClaimModule {}
