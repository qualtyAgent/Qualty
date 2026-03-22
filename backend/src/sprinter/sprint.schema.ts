import { boolean, jsonb, pgTable, real, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

import { tokens } from '../token/token.schema';
import { SprintCheckResult } from '../types/sprinter';
import { DomainCheckResult } from '../types/verification-pipeline';

export const sprints = pgTable('sprints', {
  id: uuid().primaryKey().defaultRandom(),

  checks: jsonb().notNull().$type<SprintCheckResult[]>(),
  pagesVisited: jsonb().notNull().$type<string[]>(),
  siteUnreachable: boolean().notNull().default(false),
  durationMs: real().notNull(),
  error: varchar(),
  domainCheckResult: jsonb().$type<DomainCheckResult | null>(),

  tokenAddress: varchar({ length: 128 })
    .notNull()
    .references(() => tokens.address, { onDelete: 'cascade' }),

  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

// Relations defined in the barrel schema file to avoid circular imports
