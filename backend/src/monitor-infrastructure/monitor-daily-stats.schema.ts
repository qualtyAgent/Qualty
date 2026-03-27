import { date, integer, pgTable } from 'drizzle-orm/pg-core';

export const monitorDailyStats = pgTable('monitor_daily_stats', {
  date: date().primaryKey(),
  totalLaunched: integer().notNull().default(0),
  utilityDetected: integer().notNull().default(0),
  verifiedCount: integer().notNull().default(0),
  droppedCount: integer().notNull().default(0),
});
