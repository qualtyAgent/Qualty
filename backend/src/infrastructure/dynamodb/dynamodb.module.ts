/**
 * @module DynamoDB NestJS module with `forRoot` / `forFeature` pattern.
 *
 * Follows the same pattern as `BullModule` and `TypeOrmModule`:
 * - `forRoot()` — sets up the shared client connection (call once in AppModule)
 * - `forFeature(tableName)` — registers a table-scoped {@link DynamoDBTable} provider
 */

import { DynamicModule, Module } from '@nestjs/common';

import { getDynamoDBTableToken } from './dynamodb.tokens';
import { DynamoDBClientService } from './dynamodb-client.service';
import { DynamoDBTable } from './dynamodb-table';

@Module({})
export class DynamoDBModule {
  /**
   * Initializes the shared DynamoDB client connection.
   * Call once in `AppModule`. Marked `global: true` so `forFeature()` modules
   * can access `DynamoDBClientService` without importing `forRoot()` again —
   * same pattern as `TypeOrmModule.forRoot()`.
   */
  static forRoot(): DynamicModule {
    return {
      module: DynamoDBModule,
      global: true,
      providers: [DynamoDBClientService],
      exports: [DynamoDBClientService],
    };
  }

  /**
   * Registers a {@link DynamoDBTable} provider scoped to a specific table.
   * Import in any module that needs to interact with that table, then inject
   * with `@InjectDynamoTable(tableName)`.
   *
   * @example
   * // In your module:
   * imports: [DynamoDBModule.forFeature('qualty-learnings')]
   *
   * // In your service:
   * constructor(@InjectDynamoTable('qualty-learnings') private readonly table: DynamoDBTable) {}
   */
  static forFeature(tableName: string): DynamicModule {
    // Build a unique injection token for this table name.
    const token = getDynamoDBTableToken(tableName);

    return {
      module: DynamoDBModule,
      providers: [
        {
          provide: token,
          // Factory creates a DynamoDBTable bound to this table name.
          // DynamoDBClientService is available because forRoot() is global.
          useFactory: (client: DynamoDBClientService) => new DynamoDBTable(client, tableName),
          inject: [DynamoDBClientService],
        },
      ],
      exports: [token],
    };
  }
}
