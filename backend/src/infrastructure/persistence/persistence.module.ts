import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ClaimEntity } from './entities/claim.entity';
import { TokenEntity } from './entities/token.entity';
import { ClaimsRepository } from './repositories/claims.repository';
import { TokenRepository } from './repositories/token.repository';
import { buildTypeOrmModuleOptions } from './typeorm.config';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      useFactory: () => buildTypeOrmModuleOptions(),
    }),
    TypeOrmModule.forFeature([TokenEntity, ClaimEntity]),
  ],
  providers: [ClaimsRepository, TokenRepository],
  exports: [ClaimsRepository, TokenRepository],
})
export class PersistenceModule {}
