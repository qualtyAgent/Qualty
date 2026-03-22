import { Injectable, Logger } from '@nestjs/common';
import { desc, eq } from 'drizzle-orm';

import { InjectDrizzle } from '../infrastructure/persistence/drizzle.inject';
import { DrizzleDB } from '../infrastructure/persistence/drizzle.provider';
import { ClaimVerdict } from '../types/verification';
import { ClaimRow, ClaimVerdictInsert, ClaimVerdictRow, ClaimVerdictWithClaim } from './claim.converters';
import { claims } from './claim.schema';
import { claimVerdicts } from './claim-verdict.schema';

@Injectable()
export class ClaimVerdictRepository {
  private readonly logger = new Logger(ClaimVerdictRepository.name);

  constructor(@InjectDrizzle() private readonly db: DrizzleDB) {}

  /**
   * Fetches every verdict ever recorded for a token's claims, across all
   * verification runs. Results are ordered by `id DESC` (most recent first)
   * so the first verdict per claim group is the latest one.
   *
   * Used by {@link ClaimService.findBestVerdicts} to pick the best historical
   * verdict per claim (e.g. prefer `verified` over later `inconclusive`).
   */
  async findAllForToken(address: string): Promise<ClaimVerdictWithClaim[]> {
    // Single SQL query: JOIN claim_verdicts → claims, filter by token address.
    const rows = await this.db
      .select()
      .from(claimVerdicts)
      .innerJoin(claims, eq(claimVerdicts.claimId, claims.id))
      .where(eq(claims.tokenAddress, address))
      .orderBy(desc(claimVerdicts.id));

    return rows.map((r) => ({ ...r.claim_verdicts, claim: r.claims }));
  }

  /**
   * Saves browser agent verdicts for a verification run.
   * Matches each verdict to its claim by claim text, then inserts
   * verdict rows linking each to both the verification and the original claim.
   *
   * @param verificationId - The verification run these verdicts belong to
   * @param claimRows - The claim rows for this token (used for FK linking)
   * @param verdicts - The browser agent's per-claim verdicts
   */
  async saveVerdicts(
    verificationId: number,
    claimRows: ClaimRow[],
    verdicts: ClaimVerdict[],
  ): Promise<ClaimVerdictRow[]> {
    const claimMap = new Map(claimRows.map((c) => [c.claim, c]));

    const values: ClaimVerdictInsert[] = [];
    for (const verdict of verdicts) {
      const claimRow = claimMap.get(verdict.claim);
      if (!claimRow) {
        this.logger.warn(
          `Verdict for unknown claim text (verification ${verificationId}): "${verdict.claim.slice(0, 80)}"`,
        );
        continue;
      }

      values.push({
        status: verdict.status,
        evidence: verdict.evidence,
        reasonCode: verdict.reasonCode,
        confidence: verdict.confidence,
        claimId: claimRow.id,
        verificationId,
      });
    }

    if (values.length === 0) return [];

    return this.db.insert(claimVerdicts).values(values).returning();
  }
}
