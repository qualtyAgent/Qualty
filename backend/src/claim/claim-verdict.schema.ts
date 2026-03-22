import { integer, pgEnum, pgTable, real, serial, text, timestamp } from 'drizzle-orm/pg-core';

import { CLAIM_REASON_CODES, CLAIM_STATUSES } from '../types/verification';
import { verifications } from '../verification/verification.schema';
import { claims } from './claim.schema';

export const claimVerdictsStatusEnum = pgEnum('claim_verdicts_status_enum', [...CLAIM_STATUSES]);

export const claimVerdictsReasonCodeEnum = pgEnum('claim_verdicts_reason_code_enum', [...CLAIM_REASON_CODES]);

export const claimVerdicts = pgTable('claim_verdicts', {
  id: serial().primaryKey(),

  status: claimVerdictsStatusEnum().notNull(),
  evidence: text().notNull(),
  reasonCode: claimVerdictsReasonCodeEnum().notNull(),
  confidence: real().notNull(),

  verificationId: integer()
    .notNull()
    .references(() => verifications.id, { onDelete: 'cascade' }),
  claimId: integer()
    .notNull()
    .references(() => claims.id, { onDelete: 'cascade' }),

  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

// Relations defined in the barrel schema file to avoid circular imports
