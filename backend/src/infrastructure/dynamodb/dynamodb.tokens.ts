/**
 * @module Injection tokens and decorator for DynamoDB table providers.
 *
 * Each table registered via `DynamoDBModule.forFeature()` gets a unique
 * injection token. `@InjectDynamoTable` is syntactic sugar for
 * `@Inject(getDynamoDBTableToken(tableName))`.
 */

import { Inject } from '@nestjs/common';

/**
 * Builds the injection token string for a DynamoDB table.
 * Used internally by `DynamoDBModule.forFeature()` and `@InjectDynamoTable()`.
 *
 * @example getDynamoDBTableToken('qualty-learnings') → 'DYNAMODB_TABLE_qualty-learnings'
 */
export const getDynamoDBTableToken = (tableName: string): string => `DYNAMODB_TABLE_${tableName}`;

/**
 * Parameter decorator that injects the {@link DynamoDBTable} instance
 * for the given table name. The table must be registered via
 * `DynamoDBModule.forFeature(tableName)` in the consuming module's imports.
 *
 * @example
 * constructor(@InjectDynamoTable('qualty-learnings') private readonly table: DynamoDBTable) {}
 */
export const InjectDynamoTable = (tableName: string): ParameterDecorator => Inject(getDynamoDBTableToken(tableName));
