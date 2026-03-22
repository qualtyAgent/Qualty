import { ClaimVerdictWithClaim, toClaimVerdict } from '../claim/claim.converters';
import { ClaimVerdict, VerificationResult } from '../types/verification';
import { verifications } from './verification.schema';

/** A single row from the `verifications` table as returned by Drizzle. */
export type VerificationRow = typeof verifications.$inferSelect;

/** A verification row with its claim verdicts (each including the claim relation). */
export type VerificationWithVerdicts = VerificationRow & { claimVerdicts: ClaimVerdictWithClaim[] };

/**
 * True if this run has produced a verdict for every claim on the token.
 * Uses the verdict count — if verdicts are non-empty and all have a status,
 * the browser agent finished all claims.
 */
export const allClaimsVerified = (row: VerificationWithVerdicts): boolean =>
  row.claimVerdicts.length > 0 && row.claimVerdicts.every((v) => !!v.status);

/**
 * Reconstructs a VerificationResult from the cached metadata and
 * per-claim verdicts. Returns null if the browser agent hasn't run yet.
 */
export const toVerificationResult = (row: VerificationWithVerdicts): VerificationResult | null => {
  if (!row.verificationMetadata) return null;

  return {
    metadata: row.verificationMetadata,
    verdicts: row.claimVerdicts.map(toClaimVerdict).filter((v): v is ClaimVerdict => v !== null),
  };
};
