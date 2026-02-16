import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Token } from '../../../types/token';
import { TwitterAnalysis } from '../../../types/twitter';
import { ClaimEntity } from '../entities/claim.entity';
import { TokenEntity } from '../entities/token.entity';

export interface SaveClaimsExtractionInput {
  twitterUrl?: string | null;
  analysis: TwitterAnalysis;
  token: Pick<Token, 'address' | 'name' | 'symbol' | 'website'>;
}

@Injectable()
export class ClaimsRepository {
  constructor(
    @InjectRepository(TokenEntity)
    private readonly repository: Repository<TokenEntity>,
  ) {}

  async saveClaimsExtraction(input: SaveClaimsExtractionInput): Promise<TokenEntity> {
    const tokenAddress = input.token.address;
    const claims: ClaimEntity[] = input.analysis.claims.map((claim, index) => {
      const entity = new ClaimEntity();
      entity.position = index;
      entity.claim = claim.claim;
      entity.mentions = claim.mentions;
      entity.verify = claim.verify;
      entity.details = claim.details?.length ? claim.details : null;
      return entity;
    });

    return this.repository.manager.transaction(async (manager) => {
      await manager
        .getRepository(ClaimEntity)
        .createQueryBuilder()
        .delete()
        .where('token_address = :address', { address: tokenAddress })
        .execute();

      const tokenEntity = manager.getRepository(TokenEntity).create({
        twitterUrl: input.twitterUrl ?? null,
        tweetsUsed: input.analysis.tweetsUsed?.length ? input.analysis.tweetsUsed : null,
        cost: input.analysis.cost ?? null,
        address: tokenAddress,
        website: input.token.website || null,
        name: input.token.name,
        symbol: input.token.symbol,
        claims,
      });

      return manager.getRepository(TokenEntity).save(tokenEntity);
    });
  }
}
