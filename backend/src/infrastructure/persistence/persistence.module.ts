import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { DynamoDBService } from './dynamodb.service';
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
  ],
  providers: [DynamoDBService, ClaimsRepository, LearningsRepository, TokenRepository],
  exports: [ClaimsRepository, LearningsRepository, TokenRepository],
})
export class PersistenceModule {}
