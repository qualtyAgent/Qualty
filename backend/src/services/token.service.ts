import { Injectable } from '@nestjs/common';

import { TokenRepository } from '../infrastructure/persistence/repositories/token.repository';
import { Token } from '../types/token';
import { TwitterProfile } from '../types/twitter';

// ====================================================================
// TokenService — persistence and cache layer for token metadata.
//
// Provides a service-level API over TokenRepository for other services
// to use. Keeps TokenMetadataService focused on external API fetching.
// ====================================================================

@Injectable()
export class TokenService {
  constructor(private readonly tokenRepository: TokenRepository) {}

  /**
   * Looks up a token in the DB cache and returns it as a plain Token.
   * Returns null if the token has never been fetched/persisted.
   */
  async findCached(address: string): Promise<Token | null> {
    const entity = await this.tokenRepository.findByAddress(address);
    return entity?.toToken() ?? null;
  }

  /**
   * Persists a freshly fetched token to the DB (upsert).
   * The twitter URL from DexScreener is included in the token object.
   */
  async save(token: Token): Promise<void> {
    await this.tokenRepository.saveToken(token);
  }

  /**
   * Returns the cached twitter profile fields for a token.
   * Returns null if the token doesn't exist or has no twitter data.
   */
  async getTwitterProfile(address: string): Promise<TwitterProfile | null> {
    const entity = await this.tokenRepository.findByAddress(address);
    return entity?.toTwitterProfile() ?? null;
  }

  /**
   * Updates the twitter profile fields (handle, bio, followers) on an
   * existing token row. Called after SocialData extraction to cache the
   * profile data for later cache reconstruction.
   */
  async updateTwitterProfile(address: string, profile: TwitterProfile): Promise<void> {
    await this.tokenRepository.updateTwitterProfile(address, profile);
  }
}
