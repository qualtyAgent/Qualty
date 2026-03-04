/**
 * @module token/token.module
 *
 * Feature module for token metadata. Registers the TokenEntity with TypeORM
 * and provides TokenService (DB persistence) and TokenMetadataService
 * (external API fetching from DexScreener / pump.fun).
 */
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { TokenEntity } from './token.entity';
import { TokenRepository } from './token.repository';
import { TokenService } from './token.service';
import { TokenMetadataService } from './token-metadata.service';

@Module({
  imports: [TypeOrmModule.forFeature([TokenEntity])],
  providers: [TokenRepository, TokenService, TokenMetadataService],
  exports: [TokenService, TokenMetadataService],
})
export class TokenModule {}
