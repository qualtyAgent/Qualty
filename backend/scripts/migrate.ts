/**
 * Runs pending Drizzle migrations against the database.
 *
 * Uses the runtime `migrate()` from `drizzle-orm/node-postgres/migrator`
 * instead of `drizzle-kit migrate` which has a known hang bug with the
 * pg driver on macOS (https://github.com/drizzle-team/drizzle-orm/issues/4451).
 *
 * Usage: npx tsx scripts/migrate.ts
 */
import '../src/utils/load-env';

import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';

import { CONFIG } from '../src/config';

const { db } = CONFIG;
const pool = new Pool({
  host: db.host,
  port: db.port,
  user: db.username,
  password: db.password,
  database: db.database,
});

const run = async () => {
  console.log(`[migrate] Connecting to ${db.host}:${db.port}/${db.database}...`);
  const client = await pool.connect();
  client.release();

  const database = drizzle(pool);
  console.log('[migrate] Running pending migrations...');
  await migrate(database, { migrationsFolder: './drizzle' });
  console.log('[migrate] Done');
  await pool.end();
};

run().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[migrate] Failed: ${message}`);
  process.exit(1);
});
