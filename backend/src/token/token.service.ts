import { Injectable } from '@nestjs/common';

import { ExtractionStatus, MonitoredTokenData, Token } from '../types/token';
import { TwitterProfile } from '../types/twitter';
import { toToken, toTwitterProfile } from './token.converters';
import { TokenRepository } from './token.repository';

/**
 * @module token/token.service
 *
 * Persistence and cache layer for token metadata. Provides a service-level
 * API over TokenRepository for other modules. Keeps TokenMetadataService
 * focused on external API fetching.
 */
@Injectable()
export class TokenService {
  constructor(private readonly tokenRepository: TokenRepository) {}

  /**
   * Looks up a token in the DB cache and returns it as a plain Token.
   * Returns null if the token has never been fetched/persisted.
   */
  async findCached(address: string): Promise<Token | null> {
    const row = await this.tokenRepository.findByAddress(address);
    return row ? toToken(row) : null;
  }

  /**
   * Persists a freshly fetched token to the DB (upsert).
   * The twitter URL from DexScreener is included in the token object.
   */
  async save(token: Token): Promise<void> {
    await this.tokenRepository.saveToken(token);
  }

  /**
   * Persists a token detected by the Qualty Monitor.
   * Only has basic metadata from IPFS — no marketCap, liquidity, or DexScreener data.
   */
  async saveMonitoredToken(data: MonitoredTokenData): Promise<void> {
    await this.tokenRepository.saveMonitoredToken(data);
  }

  /** Updates the extraction status on a token after stage 2 completes. */
  async updateExtractionStatus(address: string, status: ExtractionStatus): Promise<void> {
    await this.tokenRepository.updateExtractionStatus(address, status);
  }

  /**
   * Returns the cached twitter profile fields for a token.
   * Returns null if the token doesn't exist or has no twitter data.
   */
  async getTwitterProfile(address: string): Promise<TwitterProfile | null> {
    const row = await this.tokenRepository.findByAddress(address);
    return row ? toTwitterProfile(row) : null;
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
