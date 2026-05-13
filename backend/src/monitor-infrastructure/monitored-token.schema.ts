import { index, pgEnum, pgTable, timestamp, varchar } from 'drizzle-orm/pg-core';

import { tokens } from '../token/token.schema';
import { MonitoredTokenStatus } from '../types/monitor-status';

export const monitoredTokensStatusEnum = pgEnum('monitored_tokens_status_enum', [
  MonitoredTokenStatus.Monitoring,
  MonitoredTokenStatus.InQueue,
  MonitoredTokenStatus.Verifying,
  MonitoredTokenStatus.VerificationComplete,
  MonitoredTokenStatus.NoClaims,
  MonitoredTokenStatus.Failed,
  MonitoredTokenStatus.TriggerFailed,
  MonitoredTokenStatus.ServiceError,
]);

export const monitoredTokens = pgTable(
  'monitored_tokens',
  {
    address: varchar()
      .primaryKey()
      .references(() => tokens.address, { onDelete: 'cascade' }),

    status: monitoredTokensStatusEnum().notNull().default(MonitoredTokenStatus.Monitoring),

    detectedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [index().on(table.status)],
);

// Relations defined in the barrel schema file to avoid circular imports
