import { TokenRow } from '../token/token.converters';
import { MonitorFeedToken } from '../types/monitor';
import { monitoredTokens } from './monitored-token.schema';

/** A single row from the `monitored_tokens` table as returned by Drizzle. */
export type MonitoredTokenRow = typeof monitoredTokens.$inferSelect;

/** A monitored token row with its token relation loaded. */
export type MonitoredTokenWithToken = MonitoredTokenRow & { token: TokenRow };

/** Converts a monitored token row (with token relation) to a {@link MonitorFeedToken} for WebSocket broadcast. */
export const toFeedToken = (row: MonitoredTokenWithToken): MonitorFeedToken => ({
  address: row.address,
  symbol: row.token.symbol,
  name: row.token.name,
  image: row.token.image ?? null,
  twitterUrl: row.token.twitterUrl ?? null,
  twitterHandle: row.token.twitterHandle ?? null,
  websiteUrl: row.token.website ?? '',
  detectedAt: row.detectedAt.toISOString(),
});
