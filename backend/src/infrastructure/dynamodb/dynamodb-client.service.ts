/**
 * @module DynamoDB client lifecycle manager.
 *
 * Creates the AWS DynamoDB client on startup and destroys it on shutdown.
 * This is the shared connection layer — individual tables get their own
 * {@link DynamoDBTable} instance via `DynamoDBModule.forFeature()`.
 */

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { CONFIG } from '../../config';

/**
 * Manages the DynamoDB client lifecycle. Created once by `DynamoDBModule.forRoot()`
 * and shared across all `DynamoDBTable` instances.
 *
 * Uses explicit credentials from {@link CONFIG.aws} instead of the SDK's default
 * credential chain, because the shell may have `AWS_PROFILE` set to a different
 * account (e.g., a work profile).
 */
@Injectable()
export class DynamoDBClientService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DynamoDBClientService.name);
  private client!: DynamoDBClient;
  private docClient!: DynamoDBDocumentClient;

  /**
   * Creates the DynamoDB client with explicit credentials from CONFIG.
   * Called automatically by NestJS during module initialization.
   */
  async onModuleInit(): Promise<void> {
    const { aws } = CONFIG;

    // Create the low-level DynamoDB client with explicit credentials.
    this.client = new DynamoDBClient({
      region: aws.region,
      credentials: {
        accessKeyId: aws.accessKeyId,
        secretAccessKey: aws.secretAccessKey,
      },
    });

    // Wrap with the Document Client for simplified JSON marshalling.
    // removeUndefinedValues ensures we get clean items without undefined fields.
    this.docClient = DynamoDBDocumentClient.from(this.client, {
      marshallOptions: { removeUndefinedValues: true },
    });

    this.logger.log('Client initialized');
  }

  /** Destroys the DynamoDB client on application shutdown. */
  async onModuleDestroy(): Promise<void> {
    this.client.destroy();
  }

  /** Returns the Document Client for sending commands. Used by DynamoDBTable. */
  getDocClient(): DynamoDBDocumentClient {
    return this.docClient;
  }
}
