import { Module } from '@nestjs/common';

import { CONFIG } from '../config';
import { DynamoDBModule } from '../infrastructure/dynamodb';
import { LearningService } from './learning.service';

/**
 * Provides the browser agent's learning persistence layer.
 * Imports a table-scoped DynamoDB provider for the learnings table
 * and exports {@link LearningService} for consumers (e.g. VerificationService).
 */
@Module({
  imports: [DynamoDBModule.forFeature(CONFIG.aws.dynamoLearningsTable)],
  providers: [LearningService],
  exports: [LearningService],
})
export class LearningModule {}
