import { type FactoryProvider, Logger } from '@nestjs/common';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import { CONFIG } from '../../config';
import * as schema from './schema';

/** NestJS injection token for the Drizzle database instance. */
export const DRIZZLE_DB = Symbol('DRIZZLE_DB');

/** Typed Drizzle database instance with full schema awareness. */
export type DrizzleDB = NodePgDatabase<typeof schema>;

/**
 * NestJS factory provider — creates a connection pool, verifies
 * connectivity with a test query, and wraps it with Drizzle.
 * Fails fast on startup if the DB is unreachable (matching the old
 * TypeORM behavior where boot failed immediately on connection errors).
 */
export const drizzleProvider: FactoryProvider<DrizzleDB> = {
  provide: DRIZZLE_DB,
  useFactory: async () => {
    const logger = new Logger('DrizzleProvider');
    const { db } = CONFIG;
    const pool = new Pool({
      host: db.host,
      port: db.port,
      user: db.username,
      password: db.password,
      database: db.database,
      max: db.poolMax,
    });

    // Fail fast — verify the DB is reachable before the app reports healthy
    const client = await pool.connect();
    client.release();
    logger.log(`Connected to PostgreSQL at ${db.host}:${db.port}/${db.database}`);

    return drizzle(pool, { schema, casing: 'snake_case' });
  },
};
