/**
 * @module public-api/public-api.module
 *
 * NestJS feature module for the read-only public API.
 * Imports domain modules for DB lookups and registers the
 * controller + service. No entities of its own — purely orchestrates
 * existing data from token, claim, verification, and sprinter modules.
 */

import { Module } from '@nestjs/common';

import { ClaimModule } from '../claim';
import { SprinterModule } from '../sprinter';
import { TokenModule } from '../token';
import { VerificationModule } from '../verification';
import { PublicApiController } from './public-api.controller';
import { PublicApiService } from './public-api.service';

@Module({
  imports: [TokenModule, ClaimModule, VerificationModule, SprinterModule],
  controllers: [PublicApiController],
  providers: [PublicApiService],
})
export class PublicApiModule {}
