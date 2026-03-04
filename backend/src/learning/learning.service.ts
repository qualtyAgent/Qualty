/**
 * @module Browser agent learning persistence and scoring.
 *
 * Manages learnings stored in DynamoDB — cross-claim knowledge that the
 * browser agent accumulates over time. Handles capacity limits, score
 * boosting/decay, and pruning of low-quality learnings.
 */

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as crypto from 'crypto';

import { CONFIG } from '../config';
import { DynamoDBTable, InjectDynamoTable } from '../infrastructure/dynamodb';
import { Learning } from '../services/browser-agent/types';

// Maximum number of learnings stored. When full, lowest-scored is replaced.
const MAX_LEARNINGS = 50;

// Minimum score threshold — learnings below this are pruned.
const MIN_SCORE = 0.2;

// Score adjustment constants.
const SUCCESS_BOOST = 0.2;
const FAILURE_DECAY = 0.3;

/**
 * DynamoDB-backed learning storage for the browser agent.
 *
 * Both dev and prod access the same DynamoDB table using AWS credentials.
 * Items are stored with snake_case field names matching the Learning interface
 * directly — no camelCase↔snake_case mapping needed.
 *
 * Verifies table connectivity on startup — the app won't start if DynamoDB
 * is unreachable.
 */
@Injectable()
export class LearningService implements OnModuleInit {
  private readonly logger = new Logger(LearningService.name);

  constructor(
    @InjectDynamoTable(CONFIG.aws.dynamoLearningsTable)
    private readonly table: DynamoDBTable,
  ) {}

  /**
   * Verifies the DynamoDB table is reachable by scanning 1 item.
   * If this fails, the error propagates and crashes the app on startup.
   */
  async onModuleInit(): Promise<void> {
    await this.table.scan(1);
    this.logger.log('DynamoDB table verified');
  }

  /**
   * Loads all learnings from DynamoDB, sorted by score descending.
   * DynamoDB Scan returns items in no particular order, so we sort in memory.
   */
  async findAll(): Promise<Learning[]> {
    // Scan the entire table — with MAX_LEARNINGS=50 and ~1.3KB each, this is ~65KB.
    const items = await this.table.scan<Learning>();

    // Sort by score descending (highest quality learnings first).
    items.sort((a, b) => b.score - a.score);
    return items;
  }

  /**
   * Saves a new learning to DynamoDB with a fresh UUID.
   * Enforces the MAX_LEARNINGS cap — if full, deletes the lowest-scored entry first.
   */
  async save(learning: Learning): Promise<void> {
    // Load all items to check capacity and find the lowest-scored one.
    const all = await this.findAll();

    if (all.length >= MAX_LEARNINGS) {
      // findAll() returns sorted by score DESC, so the last item is the lowest.
      const lowest = all[all.length - 1];
      if (lowest) {
        await this.table.delete(lowest.id);
      }
    }

    // Insert the new learning with a fresh UUID.
    // Store fields matching the Learning interface directly (snake_case).
    await this.table.put({
      id: crypto.randomUUID(),
      created: new Date().toISOString(),
      score: learning.score,
      site_pattern: learning.site_pattern,
      obstacle: learning.obstacle,
      solution: learning.solution,
      proof_sketch: learning.proof_sketch,
      claim_keywords: learning.claim_keywords,
      times_used: learning.times_used,
      times_succeeded: learning.times_succeeded,
    });
  }

  /**
   * Updates a learning's score after it was used in a verification.
   * success=true → boost score (+0.2), success=false → decay score (-0.3).
   * Prunes the learning entirely if score drops below MIN_SCORE (0.2).
   */
  async updateScore(id: string, success: boolean): Promise<void> {
    // Fetch the current item to read its score.
    const item = await this.table.get<Learning>(id);
    if (!item) return;

    // Calculate the new score.
    const newScore = success ? item.score + SUCCESS_BOOST : item.score - FAILURE_DECAY;

    // Prune if score dropped too low.
    if (newScore < MIN_SCORE) {
      await this.table.delete(id);
      return;
    }

    // Update score, times_used, and (if success) times_succeeded atomically.
    // DynamoDB UpdateCommand uses expression syntax to modify specific attributes.
    const updateExpr = success
      ? 'SET score = :newScore, times_used = times_used + :one, times_succeeded = times_succeeded + :one'
      : 'SET score = :newScore, times_used = times_used + :one';

    await this.table.update(id, updateExpr, {
      ':newScore': newScore,
      ':one': 1,
    });
  }
}
