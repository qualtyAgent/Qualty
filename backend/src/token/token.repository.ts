import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { InjectDrizzle } from '../infrastructure/persistence/drizzle.inject';
import { DrizzleDB } from '../infrastructure/persistence/drizzle.provider';
import { ExtractionStatus, MonitoredTokenData, Token } from '../types/token';
import { TwitterProfile } from '../types/twitter';
import { TokenRow } from './token.converters';
import { tokens } from './token.schema';

@Injectable()
export class TokenRepository {
  constructor(@InjectDrizzle() private readonly db: DrizzleDB) {}

  /**
   * Upserts a token row with all metadata fields.
   * Uses INSERT ... ON CONFLICT UPDATE for existing PKs.
   * The twitter URL from DexScreener is saved as `twitterUrl` — the profile
   * fields (handle, bio, followers) are updated separately via `updateTwitterProfile`.
   */
  async saveToken(token: Token): Promise<TokenRow> {
    const values = {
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
    };

    const [row] = await this.db
      .insert(tokens)
      .values(values)
      .onConflictDoUpdate({
        target: tokens.address,
        set: { ...values, extractionStatus: null, updatedAt: new Date() },
      })
      .returning();

    return row;
  }

  /**
   * Saves a token detected by the monitor. If the token already exists
   * (e.g., from a manual scan with full DexScreener data), only fills in
   * fields that are currently null — never overwrites existing data.
   * Sets `isFromMonitor = true` to distinguish from manually scanned tokens.
   */
  async saveMonitoredToken(data: MonitoredTokenData): Promise<TokenRow> {
    const existing = await this.db.query.tokens.findFirst({
      where: eq(tokens.address, data.address),
    });

    if (existing) {
      const [row] = await this.db
        .update(tokens)
        .set({
          symbol: existing.symbol || data.symbol,
          name: existing.name || data.name,
          image: existing.image ?? data.image ?? null,
          website: existing.website ?? data.website ?? null,
          twitterUrl: existing.twitterUrl ?? data.twitterUrl ?? null,
          twitterHandle: existing.twitterHandle ?? data.twitterHandle ?? null,
          isFromMonitor: true,
          updatedAt: new Date(),
        })
        .where(eq(tokens.address, data.address))
        .returning();

      return row;
    }

    const [row] = await this.db
      .insert(tokens)
      .values({
        // Core identity
        address: data.address,
        symbol: data.symbol,
        name: data.name,

        // Token metadata
        image: data.image ?? null,
        website: data.website ?? null,
        twitterUrl: data.twitterUrl ?? null,
        twitterHandle: data.twitterHandle ?? null,

        // Monitor
        isFromMonitor: true,
      })
      .returning();

    return row;
  }

  /**
   * Finds a token by contract address and returns the raw row.
   * Returns null if no token with this address exists in the DB.
   */
  async findByAddress(address: string): Promise<TokenRow | null> {
    const row = await this.db.query.tokens.findFirst({
      where: eq(tokens.address, address),
    });

    return row ?? null;
  }

  /** Updates the extraction status on an existing token row. */
  async updateExtractionStatus(address: string, status: ExtractionStatus): Promise<void> {
    await this.db
      .update(tokens)
      .set({ extractionStatus: status, updatedAt: new Date() })
      .where(eq(tokens.address, address));
  }

  /**
   * Updates the twitter profile fields on an existing token row.
   * Called after claim extraction to cache the SocialData profile data
   * (handle, bio, followers).
   */
  async updateTwitterProfile(address: string, profile: TwitterProfile): Promise<void> {
    await this.db
      .update(tokens)
      .set({
        twitterHandle: profile.handle,
        twitterBio: profile.bio ?? null,
        twitterFollowers: profile.followers ?? null,
        updatedAt: new Date(),
      })
      .where(eq(tokens.address, address));
  }
}
