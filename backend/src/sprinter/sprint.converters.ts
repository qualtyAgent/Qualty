import { TokenRow, toToken } from '../token/token.converters';
import { SprintResult } from '../types/sprinter';
import { sprints } from './sprint.schema';

/** A single row from the `sprints` table as returned by Drizzle. */
export type SprintRow = typeof sprints.$inferSelect;

/** A sprint row with its token relation loaded. */
export type SprintWithToken = SprintRow & { token: TokenRow };

/**
 * Converts a sprint row (with token relation) into the SprintResult
 * interface sent to the frontend.
 */
export const toSprintResult = (row: SprintWithToken): SprintResult => ({
  tokenResult: toToken(row.token),
  domainCheckResult: row.domainCheckResult ?? null,
  checks: row.checks,
  pagesVisited: row.pagesVisited,
  durationMs: row.durationMs,
  siteUnreachable: row.siteUnreachable,
  error: row.error ?? undefined,
});
