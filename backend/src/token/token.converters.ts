import { ExtractionStatus, Token } from '../types/token';
import { TwitterProfile } from '../types/twitter';
import { tokens } from './token.schema';

/** A single row from the `tokens` table as returned by Drizzle. */
export type TokenRow = typeof tokens.$inferSelect;

/**
 * Converts a tokens row into the plain Token interface.
 * Nullable DB columns are mapped to `undefined` via `??` so the
 * Token type stays clean (optional, not nullable).
 */
export const toToken = (row: TokenRow): Token => ({
  address: row.address,
  name: row.name,
  symbol: row.symbol,
  image: row.image ?? undefined,
  marketCap: row.marketCap,
  liquidity: row.liquidity,
  dexUrl: row.dexUrl ?? undefined,
  website: row.website ?? undefined,
  websites: row.websites ?? [],
  twitter: row.twitterUrl ?? undefined,
  telegram: row.telegram ?? undefined,
  extractionStatus: (row.extractionStatus as ExtractionStatus) ?? null,
});

/**
 * Extracts the cached Twitter/X profile from a tokens row.
 * Returns null if no twitter handle has been stored yet.
 */
export const toTwitterProfile = (row: TokenRow): TwitterProfile | null => {
  if (!row.twitterHandle) return null;

  return {
    handle: row.twitterHandle,
    bio: row.twitterBio ?? undefined,
    followers: row.twitterFollowers ?? undefined,
  };
};
