/**
 * @module Table-scoped DynamoDB operations.
 *
 * Each instance is bound to a single table name, created by
 * `DynamoDBModule.forFeature()` — not directly instantiated by consumers.
 * All methods auto-fill `TableName` so callers don't repeat it.
 */

import { DeleteCommand, GetCommand, PutCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

import { DynamoDBClientService } from './dynamodb-client.service';

/**
 * Convenience wrapper around DynamoDB Document Client for a single table.
 * Instantiated by `DynamoDBModule.forFeature(tableName)` — inject via
 * `@InjectDynamoTable(tableName)`.
 *
 * Not `@Injectable()` — NestJS creates instances through the module's
 * `useFactory` provider, not through the DI class scanner.
 */
export class DynamoDBTable {
  constructor(
    private readonly clientService: DynamoDBClientService,
    private readonly tableName: string,
  ) {}

  /**
   * Scans the entire table with automatic pagination.
   * Pass `limit` to cap the number of returned items.
   */
  async scan<T extends Record<string, any> = Record<string, any>>(limit?: number): Promise<T[]> {
    const docClient = this.clientService.getDocClient();
    const items: T[] = [];
    let lastKey: Record<string, any> | undefined;

    // DynamoDB paginates scan results — keep scanning until no more pages.
    do {
      const result = await docClient.send(
        new ScanCommand({
          TableName: this.tableName,
          ExclusiveStartKey: lastKey,
          // Only set Limit on the first page — after that, keep scanning to get all items.
          ...(limit && items.length === 0 ? { Limit: limit } : {}),
        }),
      );

      if (result.Items) items.push(...(result.Items as T[]));
      lastKey = result.LastEvaluatedKey;

      // If a limit was requested and we have enough, stop early.
      if (limit && items.length >= limit) break;
    } while (lastKey);

    return limit ? items.slice(0, limit) : items;
  }

  /** Gets a single item by its partition key (`id`). Returns undefined if not found. */
  async get<T extends Record<string, any> = Record<string, any>>(id: string): Promise<T | undefined> {
    const docClient = this.clientService.getDocClient();
    const result = await docClient.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { id },
      }),
    );
    return result.Item as T | undefined;
  }

  /** Puts (creates or overwrites) an item in the table. */
  async put(item: Record<string, any>): Promise<void> {
    const docClient = this.clientService.getDocClient();
    await docClient.send(
      new PutCommand({
        TableName: this.tableName,
        Item: item,
      }),
    );
  }

  /** Deletes an item by its partition key (`id`). */
  async delete(id: string): Promise<void> {
    const docClient = this.clientService.getDocClient();
    await docClient.send(
      new DeleteCommand({
        TableName: this.tableName,
        Key: { id },
      }),
    );
  }

  /**
   * Updates specific attributes on an item using a DynamoDB update expression.
   *
   * @param id - Partition key of the item to update
   * @param expression - DynamoDB UpdateExpression (e.g. `'SET score = :val'`)
   * @param values - ExpressionAttributeValues map (e.g. `{ ':val': 42 }`)
   */
  async update(id: string, expression: string, values: Record<string, any>): Promise<void> {
    const docClient = this.clientService.getDocClient();
    await docClient.send(
      new UpdateCommand({
        TableName: this.tableName,
        Key: { id },
        UpdateExpression: expression,
        ExpressionAttributeValues: values,
      }),
    );
  }
}
