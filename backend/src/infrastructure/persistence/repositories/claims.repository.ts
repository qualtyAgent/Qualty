import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ExtractedClaim } from '../../../types/twitter';
import { ClaimEntity } from '../entities/claim.entity';
import { TokenEntity } from '../entities/token.entity';

export interface ReplaceTokenClaimsInput {
  tokenAddress: string;
  claims: ExtractedClaim[];
}

@Injectable()
export class ClaimsRepository {
  constructor(
    @InjectRepository(ClaimEntity)
    private readonly repository: Repository<ClaimEntity>,
  ) {}

  async replaceTokenClaims({ tokenAddress, claims }: ReplaceTokenClaimsInput): Promise<void> {
    await this.repository.manager.transaction(async (manager) => {
      const claimRepository = manager.getRepository(ClaimEntity);

      await claimRepository
        .createQueryBuilder()
        .delete()
        .where('token_address = :address', { address: tokenAddress })
        .execute();

      if (!claims.length) return;

      await claimRepository.save(
        claims.map((claim, position) =>
          claimRepository.create({
            position,
            claim: claim.claim,
            passCondition: claim.passCondition,
            token: { address: tokenAddress } as TokenEntity,
          }),
        ),
      );
    });
  }
}
