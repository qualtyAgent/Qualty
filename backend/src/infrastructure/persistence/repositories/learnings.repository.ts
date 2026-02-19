import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { SnakeNamingStrategy } from 'typeorm-naming-strategies';

import { Learning } from '../../../services/browser-agent/types';
import { LearningEntity } from '../entities/learning.entity';

// ============================================
// LearningsRepository — DB-backed learning storage
// ============================================
// Replaces the file-based learnings system with PostgreSQL.
// Maps between the LearningEntity (camelCase) and the Learning interface
// (snake_case) used throughout the browser-agent code.
//
// The prod DB is the single source of truth for learnings. In local dev,
// an SSH tunnel connects to the same prod DB so both environments share data.
//
// **Graceful degradation:** This repository manages its own DataSource
// (separate from NestJS's TypeORM module) so that the app boots even if
// the learnings DB is unreachable (e.g., missing SSH tunnel in local dev).
// When the connection fails, all methods return empty arrays / no-ops.

// Maximum number of learnings stored. When full, lowest-scored is replaced.
const MAX_LEARNINGS = 50;

// Minimum score threshold — learnings below this are pruned.
const MIN_SCORE = 0.2;

// Score adjustment constants.
const SUCCESS_BOOST = 0.2;
const FAILURE_DECAY = 0.3;

// ============================================
// Mapping helper: Entity (camelCase) → Learning interface (snake_case)
// ============================================
// The browser-agent code uses the Learning interface with snake_case fields
// (e.g., l.site_pattern, l.claim_keywords). The entity uses camelCase.
// This helper bridges the two without changing every usage in the codebase.

// Convert a LearningEntity row into the snake_case Learning interface.
const entityToLearning = (entity: LearningEntity): Learning => ({
  id: entity.id,
  created: entity.createdAt.toISOString(),
  score: entity.score,
  site_pattern: entity.sitePattern,
  obstacle: entity.obstacle,
  solution: entity.solution,
  proof_sketch: entity.proofSketch,
  claim_keywords: entity.claimKeywords,
  times_used: entity.timesUsed,
  times_succeeded: entity.timesSucceeded,
});

// Helper to parse an integer from an env var, with a fallback default.
const parseInteger = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

@Injectable()
export class LearningsRepository implements OnModuleInit, OnModuleDestroy {
  // Nullable — set during onModuleInit if the connection succeeds.
  // When null, all methods gracefully return empty / no-op.
  private dataSource: DataSource | null = null;
  private repository: Repository<LearningEntity> | null = null;

  // ---- Lifecycle: connect on startup, disconnect on shutdown ----

  // Called by NestJS after all modules are initialized.
  // Creates and initializes a standalone DataSource for the learnings table.
  // If the DB is unreachable, logs a warning and leaves repository null
  // so all methods gracefully degrade.
  async onModuleInit(): Promise<void> {
    try {
      this.dataSource = new DataSource({
        type: 'postgres',
        // In dev: LEARNINGS_DB_* env vars point to VPS via SSH tunnel (localhost:5433).
        // In prod: falls back to main DB env vars (same DB, no tunnel needed).
        host: process.env.LEARNINGS_DB_HOST ?? process.env.DB_HOST ?? 'localhost',
        port: parseInteger(process.env.LEARNINGS_DB_PORT ?? process.env.DB_PORT, 5432),
        username:
          process.env.LEARNINGS_DB_USER_NAME ?? process.env.DB_USER_NAME ?? process.env.DB_USERNAME ?? 'postgres',
        password: String(
          process.env.LEARNINGS_DB_PASSWORD ?? process.env.DB_USER_PASSWORD ?? process.env.DB_PASSWORD ?? 'postgres',
        ),
        // When LEARNINGS_DB_NAME_PREFIX is set, we're tunneling to the prod DB.
        // Otherwise fall back to the main DB name (same DB in prod, local DB in dev).
        database: process.env.LEARNINGS_DB_NAME_PREFIX
          ? `${process.env.LEARNINGS_DB_NAME_PREFIX}-prod`
          : (process.env.DB_NAME ?? `${process.env.DB_NAME_PREFIX ?? 'qualty'}-dev`),
        namingStrategy: new SnakeNamingStrategy(),
        entities: [LearningEntity],
        // No migrations or synchronize — table is created via the main migration system.
        synchronize: false,
        extra: {
          // Small pool — learnings are only accessed during browser-agent runs.
          max: 5,
        },
        // Fail fast on connection error instead of retrying indefinitely.
        connectTimeoutMS: 5000,
      });

      await this.dataSource.initialize();
      this.repository = this.dataSource.getRepository(LearningEntity);
      console.log('[Learnings] DB connected');
    } catch (err: any) {
      // Connection failed — log and continue. All repository methods will
      // see this.repository === null and return graceful fallbacks.
      console.warn(`[Learnings] DB connection failed (graceful fallback): ${err.message}`);
      this.dataSource = null;
      this.repository = null;
    }
  }

  // Called by NestJS on application shutdown. Closes the standalone DataSource.
  async onModuleDestroy(): Promise<void> {
    if (this.dataSource?.isInitialized) {
      await this.dataSource.destroy();
    }
  }

  // ---- Load all learnings from the DB ----
  // Returns them as the snake_case Learning interface for compatibility
  // with the rest of the browser-agent code.
  async findAll(): Promise<Learning[]> {
    if (!this.repository) return [];
    try {
      const entities = await this.repository.find({
        order: { score: 'DESC' },
      });
      return entities.map(entityToLearning);
    } catch (err: any) {
      console.warn(`[Learnings] DB read failed (graceful fallback): ${err.message}`);
      return [];
    }
  }

  // ---- Save a new learning ----
  // Enforces the MAX_LEARNINGS cap by deleting the lowest-scored entry if full.
  async save(learning: Learning): Promise<void> {
    if (!this.repository) return;
    try {
      // Check capacity — if at the limit, remove lowest-scored entry.
      const count = await this.repository.count();
      if (count >= MAX_LEARNINGS) {
        // Find and delete the lowest-scored learning to make room.
        const lowest = await this.repository.findOne({
          order: { score: 'ASC' },
        });
        if (lowest) {
          await this.repository.delete(lowest.id);
        }
      }

      // Insert the new learning, mapping from snake_case interface to camelCase entity.
      // repository.create() builds the in-memory object, save() writes it to the DB.
      await this.repository.save(
        this.repository.create({
          score: learning.score,
          sitePattern: learning.site_pattern,
          obstacle: learning.obstacle,
          solution: learning.solution,
          proofSketch: learning.proof_sketch,
          claimKeywords: learning.claim_keywords,
          timesUsed: learning.times_used,
          timesSucceeded: learning.times_succeeded,
        }),
      );
    } catch (err: any) {
      console.warn(`[Learnings] DB save failed (graceful fallback): ${err.message}`);
    }
  }

  // ---- Update a learning's score after it was used ----
  // success=true → boost score (+0.2). success=false → decay score (-0.3).
  // Prune the learning entirely if score drops below the threshold.
  async updateScore(id: string, success: boolean): Promise<void> {
    if (!this.repository) return;
    try {
      const entity = await this.repository.findOneBy({ id });
      if (!entity) return;

      // Apply score adjustment.
      entity.timesUsed++;
      if (success) {
        entity.score += SUCCESS_BOOST;
        entity.timesSucceeded++;
      } else {
        entity.score -= FAILURE_DECAY;
      }

      // Prune if score dropped too low, otherwise save updated values.
      if (entity.score < MIN_SCORE) {
        await this.repository.delete(entity.id);
      } else {
        await this.repository.save(entity);
      }
    } catch (err: any) {
      console.warn(`[Learnings] DB score update failed (graceful fallback): ${err.message}`);
    }
  }
}
