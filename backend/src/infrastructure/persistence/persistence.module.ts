import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ClaimEntity } from './entities/claim.entity';
import { TokenEntity } from './entities/token.entity';
import { ClaimsRepository } from './repositories/claims.repository';
import { LearningsRepository } from './repositories/learnings.repository';
import { TokenRepository } from './repositories/token.repository';
import { buildTypeOrmModuleOptions } from './typeorm.config';

@Module({
  imports: [
    // Main DB connection — tokens, claims, and other app data.
    TypeOrmModule.forRootAsync({
      useFactory: () => buildTypeOrmModuleOptions(),
    }),
    TypeOrmModule.forFeature([TokenEntity, ClaimEntity]),

    // Note: LearningsRepository manages its own DataSource internally
    // (not via TypeOrmModule) so the app can boot even if the learnings
    // DB is unreachable (e.g., missing SSH tunnel in local dev).
  ],
  providers: [ClaimsRepository, LearningsRepository, TokenRepository],
  exports: [ClaimsRepository, LearningsRepository, TokenRepository],
})
export class PersistenceModule {}
