import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { DynamoDBService } from './dynamodb.service';
import { ClaimEntity } from './entities/claim.entity';
import { TokenEntity } from './entities/token.entity';
import { VerificationEntity } from './entities/verification.entity';
import { ClaimRepository } from './repositories/claim.repository';
import { LearningRepository } from './repositories/learning.repository';
import { TokenRepository } from './repositories/token.repository';
import { VerificationRepository } from './repositories/verification.repository';
import { buildTypeOrmModuleOptions } from './typeorm.config';

@Module({
  imports: [
    // Main DB connection — tokens, claims, and other app data.
    TypeOrmModule.forRootAsync({
      useFactory: () => buildTypeOrmModuleOptions(),
    }),
    TypeOrmModule.forFeature([TokenEntity, VerificationEntity, ClaimEntity]),
  ],
  providers: [DynamoDBService, ClaimRepository, LearningRepository, TokenRepository, VerificationRepository],
  exports: [ClaimRepository, LearningRepository, TokenRepository, VerificationRepository],
})
export class PersistenceModule {}
