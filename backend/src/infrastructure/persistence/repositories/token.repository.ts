import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Token } from '../../../types/token';
import { TwitterAnalysis } from '../../../types/twitter';
import { TokenEntity } from '../entities/token.entity';

export interface SaveTokenExtractionInput {
  twitterUrl?: string | null;
  analysis: Pick<TwitterAnalysis, 'tweetsUsed' | 'cost'>;
  token: Pick<Token, 'address' | 'name' | 'symbol' | 'website'>;
}

@Injectable()
export class TokenRepository {
  constructor(
    @InjectRepository(TokenEntity)
    private readonly repository: Repository<TokenEntity>,
  ) {}

  async saveTokenExtraction({ twitterUrl, analysis, token }: SaveTokenExtractionInput): Promise<TokenEntity> {
    return this.repository.save(
      this.repository.create({
        address: token.address,
        symbol: token.symbol,
        name: token.name,
        twitterUrl: twitterUrl ?? null,
        website: token.website || null,
        tweetsUsed: analysis.tweetsUsed?.length ? analysis.tweetsUsed : null,
        cost: analysis.cost ?? null,
      }),
    );
  }
}
