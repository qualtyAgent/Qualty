import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Token } from '../types/token';
import { TwitterProfile } from '../types/twitter';
import { TokenEntity } from './token.entity';

@Injectable()
export class TokenRepository {
  constructor(
    @InjectRepository(TokenEntity)
    private readonly repository: Repository<TokenEntity>,
  ) {}

  /**
   * Upserts a token row with all metadata fields.
   * Uses `save()` which does INSERT ... ON CONFLICT UPDATE for existing PKs.
   * The twitter URL from DexScreener is saved as `twitterUrl` — the profile
   * fields (handle, bio, followers) are updated separately via `updateTwitterProfile`.
   */
  async saveToken(token: Token): Promise<TokenEntity> {
    return this.repository.save(
      this.repository.create({
        // Core identity
        address: token.address,
        symbol: token.symbol,
        name: token.name,

        // Token metadata (cached from DexScreener / pump.fun)
        image: token.image || null,
        marketCap: token.marketCap,
        liquidity: token.liquidity,
        dexUrl: token.dexUrl || null,
        telegram: token.telegram || null,
        websites: token.websites.length > 0 ? token.websites : null,
        website: token.website || null,

        // Twitter URL (from DexScreener socials)
        twitterUrl: token.twitter ?? null,
      }),
    );
  }

  /**
   * Saves a token detected by the monitor. If the token already exists
   * (e.g., from a manual scan with full DexScreener data), only fills in
   * fields that are currently null — never overwrites existing data.
   * Sets `isFromMonitor = true` to distinguish from manually scanned tokens.
   */
  async saveMonitorToken(data: {
    address: string;
    symbol: string;
    name: string;
    image?: string | null;
    website?: string;
    twitterUrl?: string | null;
    twitterHandle?: string | null;
  }): Promise<TokenEntity> {
    const existing = await this.repository.findOne({ where: { address: data.address } });

    if (existing) {
      existing.symbol = existing.symbol || data.symbol;
      existing.name = existing.name || data.name;
      existing.image = existing.image ?? data.image ?? null;
      existing.website = existing.website ?? data.website ?? null;
      existing.twitterUrl = existing.twitterUrl ?? data.twitterUrl ?? null;
      existing.twitterHandle = existing.twitterHandle ?? data.twitterHandle ?? null;
      existing.isFromMonitor = true;
      return this.repository.save(existing);
    }

    return this.repository.save(
      this.repository.create({
        address: data.address,
        symbol: data.symbol,
        name: data.name,
        image: data.image ?? null,
        website: data.website ?? null,
        twitterUrl: data.twitterUrl ?? null,
        twitterHandle: data.twitterHandle ?? null,
        isFromMonitor: true,
      }),
    );
  }

  /**
   * Finds a token by contract address and returns the raw entity.
   * Returns null if no token with this address exists in the DB.
   */
  async findByAddress(address: string): Promise<TokenEntity | null> {
    return this.repository.findOne({ where: { address } });
  }

  /**
   * Updates the twitter profile fields on an existing token row.
   * Called after claim extraction to cache the SocialData profile data
   * (handle, bio, followers). The twitter URL is already stored by
   * `saveToken()` from the DexScreener metadata.
   */
  async updateTwitterProfile(address: string, profile: TwitterProfile): Promise<void> {
    await this.repository.update(address, {
      twitterHandle: profile.handle,
      twitterBio: profile.bio ?? null,
      twitterFollowers: profile.followers ?? null,
    });
  }
}
