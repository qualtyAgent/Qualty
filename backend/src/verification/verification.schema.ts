import { sql } from 'drizzle-orm';
import { index, jsonb, pgTable, serial, timestamp, varchar } from 'drizzle-orm/pg-core';

import { tokens } from '../token/token.schema';
import { CostBreakdown } from '../types/cost';
import { VerificationMetadata } from '../types/verification';

export const verifications = pgTable(
  'verifications',
  {
    id: serial().primaryKey(),

    tweetsUsed: jsonb().$type<string[] | null>(),
    cost: jsonb().$type<CostBreakdown | null>(),
    verificationMetadata: jsonb().$type<VerificationMetadata | null>(),
    jobId: varchar({ length: 128 }).notNull(),

    failedAt: timestamp({ withTimezone: true }),

    tokenAddress: varchar({ length: 128 })
      .notNull()
      .references(() => tokens.address, { onDelete: 'cascade' }),

    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('IDX_verifications_token_non_failed')
      .on(table.tokenAddress, table.createdAt.desc())
      .where(sql`failed_at IS NULL`),
  ],
);

// Relations defined in the barrel schema file to avoid circular imports
