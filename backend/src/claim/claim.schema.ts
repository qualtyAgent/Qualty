import { integer, jsonb, pgEnum, pgTable, serial, text, timestamp, varchar } from 'drizzle-orm/pg-core';

import { tokens } from '../token/token.schema';
import { ClaimLane } from '../types/claim';

export const claimsPlatformEnum = pgEnum('claims_platform_enum', [
  'web',
  'game_server',
  'discord_bot',
  'telegram_bot',
  'telegram_mini_app',
  'mobile_app',
  'desktop_app',
  'browser_extension',
  'third_party_integration',
]);

export const claims = pgTable('claims', {
  id: serial().primaryKey(),
  position: integer().notNull(),
  claim: text().notNull(),
  passCondition: text().notNull(),
  platform: claimsPlatformEnum().notNull().default('web'),
  lanes: jsonb().notNull().$type<ClaimLane[]>().default(['ui']),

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
