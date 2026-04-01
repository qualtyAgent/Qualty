import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgEnum, pgTable, real, text, timestamp, varchar } from 'drizzle-orm/pg-core';

export const tokensExtractionStatusEnum = pgEnum('tokens_extraction_status_enum', [
  'no_twitter',
  'no_claims',
  'extracted',
]);

export const tokens = pgTable(
  'tokens',
  {
    address: varchar({ length: 128 }).primaryKey(),
    symbol: varchar({ length: 32 }).notNull(),
    name: varchar({ length: 255 }).notNull(),

    image: varchar({ length: 2048 }),
    marketCap: real().notNull().default(0),
    liquidity: real().notNull().default(0),
    dexUrl: varchar({ length: 2048 }),
    telegram: varchar({ length: 2048 }),
    websites: jsonb().$type<{ url: string; label: string }[] | null>(),
    website: varchar({ length: 2048 }),
    twitterUrl: varchar({ length: 2048 }),
    twitterHandle: varchar({ length: 255 }),
    twitterBio: text(),
    twitterFollowers: integer(),

    isFromMonitor: boolean().notNull().default(false),
    extractionStatus: tokensExtractionStatusEnum(),

    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('IDX_tokens_is_from_monitor')
      .on(table.isFromMonitor)
      .where(sql`is_from_monitor = true`),
  ],
);

// Relations defined in the barrel schema file to avoid circular imports
