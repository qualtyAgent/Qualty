import { ClaimPlatform, ExtractedClaim } from '../types/claim';
import { ClaimVerdict } from '../types/verification';
import { claims } from './claim.schema';
import { claimVerdicts } from './claim-verdict.schema';

/** A single row from the `claims` table as returned by Drizzle. */
export type ClaimRow = typeof claims.$inferSelect;

/** A single row from the `claim_verdicts` table as returned by Drizzle. */
export type ClaimVerdictRow = typeof claimVerdicts.$inferSelect;

/** Shape for inserting a new row into `claim_verdicts`. */
export type ClaimVerdictInsert = typeof claimVerdicts.$inferInsert;

/** A claim verdict row with its claim relation loaded. */
export type ClaimVerdictWithClaim = ClaimVerdictRow & { claim: ClaimRow };

/** Maps a claims row to a plain {@link ExtractedClaim} object (no DB metadata). */
export const toExtractedClaim = (row: ClaimRow): ExtractedClaim => ({
  claim: row.claim,
  passCondition: row.passCondition,
  platform: row.platform as ClaimPlatform,
  lanes: row.lanes,
});

/**
 * Converts a claim verdict row (with claim relation) to a ClaimVerdict.
 * Returns null if the claim relation wasn't loaded, so callers can filter gracefully.
 */
export const toClaimVerdict = (row: ClaimVerdictWithClaim): ClaimVerdict | null => {
  if (!row.claim) return null;

  return {
    claim: row.claim.claim,
    status: row.status,
    evidence: row.evidence,
    reasonCode: row.reasonCode,
    confidence: row.confidence,
  };
};
