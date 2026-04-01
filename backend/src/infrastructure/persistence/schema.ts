/**
 * Barrel re-export of all Drizzle schema tables, enums, and relations.
 * Passed to the `drizzle()` call so the relational query API works.
 *
 * Relations are defined here (not in individual schema files) to avoid
 * circular imports between modules that reference each other's tables.
 */
import { relations } from 'drizzle-orm';

// ── Tables ──────────────────────────────────────────────────────────

export { tokens, tokensExtractionStatusEnum } from '../../token/token.schema';
export { claims, claimsPlatformEnum } from '../../claim/claim.schema';
export { claimVerdicts, claimVerdictsReasonCodeEnum, claimVerdictsStatusEnum } from '../../claim/claim-verdict.schema';
export { verifications } from '../../verification/verification.schema';
export { sprints } from '../../sprinter/sprint.schema';
export { monitoredTokens, monitoredTokensStatusEnum } from '../../monitor-infrastructure/monitored-token.schema';
export { monitorDailyStats } from '../../monitor-infrastructure/monitor-daily-stats.schema';

// ── Imports for relations ───────────────────────────────────────────

import { claims } from '../../claim/claim.schema';
import { claimVerdicts } from '../../claim/claim-verdict.schema';
import { monitoredTokens } from '../../monitor-infrastructure/monitored-token.schema';
import { sprints } from '../../sprinter/sprint.schema';
import { tokens } from '../../token/token.schema';
import { verifications } from '../../verification/verification.schema';

// ── Relations ───────────────────────────────────────────────────────

export const tokensRelations = relations(tokens, ({ many }) => ({
  claims: many(claims),
  verifications: many(verifications),
  sprints: many(sprints),
}));

export const claimsRelations = relations(claims, ({ one, many }) => ({
  token: one(tokens, { fields: [claims.tokenAddress], references: [tokens.address] }),
  verdicts: many(claimVerdicts),
}));

export const claimVerdictsRelations = relations(claimVerdicts, ({ one }) => ({
  verification: one(verifications, {
    fields: [claimVerdicts.verificationId],
    references: [verifications.id],
  }),
  claim: one(claims, { fields: [claimVerdicts.claimId], references: [claims.id] }),
}));

export const verificationsRelations = relations(verifications, ({ one, many }) => ({
  token: one(tokens, { fields: [verifications.tokenAddress], references: [tokens.address] }),
  claimVerdicts: many(claimVerdicts),
}));

export const sprintsRelations = relations(sprints, ({ one }) => ({
  token: one(tokens, { fields: [sprints.tokenAddress], references: [tokens.address] }),
}));

export const monitoredTokensRelations = relations(monitoredTokens, ({ one }) => ({
  token: one(tokens, { fields: [monitoredTokens.address], references: [tokens.address] }),
}));
