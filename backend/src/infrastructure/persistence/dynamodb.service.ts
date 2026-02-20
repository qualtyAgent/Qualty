import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  ScanCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

/**
 * Manages the DynamoDB client lifecycle and exposes convenience methods
 * for common operations. Table name and credentials are read from env vars.
 * Crashes the app on startup if DynamoDB is unreachable.
 */
@Injectable()
export class DynamoDBService implements OnModuleInit, OnModuleDestroy {
  private client!: DynamoDBClient;
  private docClient!: DynamoDBDocumentClient;
  private tableName!: string;

  /**
   * Creates the DynamoDB client and verifies connectivity.
   * Throws on failure — the app won't start if DynamoDB is unreachable.
   */
  async onModuleInit(): Promise<void> {
    this.tableName = process.env.DYNAMODB_LEARNINGS_TABLE ?? 'qualty-learnings';

    // Create the low-level DynamoDB client with explicit credentials.
    // We read from process.env directly instead of relying on the SDK's
    // default credential chain, because the shell may have AWS_PROFILE
    // set to a different account (e.g., a work profile) which would
    // override our .env credentials.
    this.client = new DynamoDBClient({
      region: process.env.AWS_REGION ?? 'eu-central-1',
      ...(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY
        ? {
            credentials: {
              accessKeyId: process.env.AWS_ACCESS_KEY_ID,
              secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
            },
          }
        : {}),
    });

    // Wrap with the Document Client for simplified JSON marshalling.
    // marshall/unmarshall options ensure we get plain JS objects back
    // (no DynamoDB type wrappers like { S: "string" }).
    this.docClient = DynamoDBDocumentClient.from(this.client, {
      marshallOptions: { removeUndefinedValues: true },
    });

    // Connectivity check — scan with limit 1 to verify credentials + table exist.
    // If this fails, the error propagates and crashes the app on startup.
    await this.scan(1);

    console.log('[DynamoDB] Connected');
  }

  /** Destroys the DynamoDB client on application shutdown. */
  async onModuleDestroy(): Promise<void> {
    this.client.destroy();
  }

  // ---- Convenience methods (auto-fill TableName) ----

  /** Scans the entire table. Handles pagination automatically. Pass `limit` to cap results. */
  async scan<T extends Record<string, any> = Record<string, any>>(limit?: number): Promise<T[]> {
    const items: T[] = [];
    let lastKey: Record<string, any> | undefined;

    do {
      const result = await this.docClient.send(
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

  /** Gets a single item by its partition key. Returns undefined if not found. */
  async get<T extends Record<string, any> = Record<string, any>>(id: string): Promise<T | undefined> {
    const result = await this.docClient.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { id },
      }),
    );
    return result.Item as T | undefined;
  }

  /** Puts (creates or overwrites) an item. */
  async put(item: Record<string, any>): Promise<void> {
    await this.docClient.send(
      new PutCommand({
        TableName: this.tableName,
        Item: item,
      }),
    );
  }

  /** Deletes an item by its partition key. */
  async delete(id: string): Promise<void> {
    await this.docClient.send(
      new DeleteCommand({
        TableName: this.tableName,
        Key: { id },
      }),
    );
  }

  /** Updates specific attributes on an item using a DynamoDB update expression. */
  async update(id: string, expression: string, values: Record<string, any>): Promise<void> {
    await this.docClient.send(
      new UpdateCommand({
        TableName: this.tableName,
        Key: { id },
        UpdateExpression: expression,
        ExpressionAttributeValues: values,
      }),
    );
  }
}
