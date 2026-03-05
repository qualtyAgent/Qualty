import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { TokenEntity } from '../token/token.entity';
import { ExtractedClaim } from '../types/claim';
import { ClaimEntity } from './claim.entity';

@Injectable()
export class ClaimRepository {
  constructor(
    @InjectRepository(ClaimEntity)
    private readonly repository: Repository<ClaimEntity>,
  ) {}

  /**
   * Finds all claims belonging to a token, ordered by position.
   * Returns an empty array if no claims have been extracted yet.
   */
  async findByTokenAddress(address: string): Promise<ClaimEntity[]> {
    return this.repository.find({
      where: { token: { address } },
      order: { position: 'ASC' },
    });
  }

  /**
   * Persists extracted claims for a token. Builds ClaimEntity rows from
   * the raw extraction output and cascade-inserts them in a single round-trip.
   */
  async saveClaimsForToken(address: string, claims: ExtractedClaim[]): Promise<ClaimEntity[]> {
    const entities = claims.map((c, position) => {
      // Pass platform (may be undefined for old callers — constructor handles it)
      const entity = new ClaimEntity(position, c.claim, c.passCondition, c.platform ?? null);
      // Set the token relation so TypeORM links the FK correctly
      entity.token = { address } as TokenEntity;
      return entity;
    });

    return this.repository.save(entities);
  }
}
