import { Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';

import { InjectDrizzle } from '../infrastructure/persistence/drizzle.inject';
import { DrizzleDB } from '../infrastructure/persistence/drizzle.provider';
import { ExtractedClaim, normalizeLanes } from '../types/claim';
import { ClaimRow } from './claim.converters';
import { claims } from './claim.schema';

@Injectable()
export class ClaimRepository {
  constructor(@InjectDrizzle() private readonly db: DrizzleDB) {}

  /**
   * Finds all claims belonging to a token, ordered by position.
   * Returns an empty array if no claims have been extracted yet.
   */
  async findByTokenAddress(address: string): Promise<ClaimRow[]> {
    return this.db.query.claims.findMany({
      where: eq(claims.tokenAddress, address),
      orderBy: asc(claims.position),
    });
  }

  /**
   * Persists extracted claims for a token. Calls normalizeLanes() before
   * inserting to enforce lane invariants (replaces the TypeORM @BeforeInsert hook).
   */
  async saveClaimsForToken(address: string, extractedClaims: ExtractedClaim[]): Promise<ClaimRow[]> {
    if (extractedClaims.length === 0) return [];

    const values = extractedClaims.map((c, position) => ({
      position,
      claim: c.claim,
      passCondition: c.passCondition,
      platform: c.platform,
      lanes: normalizeLanes(c.lanes, c.platform),
      tokenAddress: address,
    }));

    return this.db.insert(claims).values(values).returning();
  }
}
