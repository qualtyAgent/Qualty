/**
 * @module claim/claim.module
 *
 * Feature module for claim extraction and verdict persistence. Provides
 * ClaimService as the public API for other modules.
 */
import { Module } from '@nestjs/common';

import { ClaimRepository } from './claim.repository';
import { ClaimService } from './claim.service';
import { ClaimVerdictRepository } from './claim-verdict.repository';

@Module({
  providers: [ClaimRepository, ClaimVerdictRepository, ClaimService],
  exports: [ClaimService],
})
export class ClaimModule {}
