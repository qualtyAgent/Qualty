/**
 * @module public-api/public-api.module
 *
 * NestJS feature module for the read-only public API.
 * Imports domain modules for DB lookups and registers versioned
 * controllers (v1 + v2) + the shared service. No entities of its own —
 * purely orchestrates existing data from token, claim, verification,
 * and sprinter modules.
 */

import { Module } from '@nestjs/common';

import { ClaimModule } from '../claim';
import { ValkeyModule } from '../infrastructure/valkey/valkey.module';
import { SprinterModule } from '../sprinter';
import { TokenModule } from '../token';
import { VerificationModule } from '../verification';
import { PublicApiService } from './public-api.service';
import { V1PublicApiController } from './v1/v1.controller';
import { V2PublicApiController } from './v2/v2.controller';

@Module({
  imports: [TokenModule, ClaimModule, VerificationModule, SprinterModule, ValkeyModule],
  controllers: [V1PublicApiController, V2PublicApiController],
  providers: [PublicApiService],
})
export class PublicApiModule {}
