import { z } from 'zod';

/** Coerces a value to a finite number, or null. */
const finiteNumber = z
  .unknown()
  .transform((v) => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (typeof v === 'string') {
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  })
  .nullable();

/** Coerces a value to a boolean, or null. */
const coercedBoolean = z
  .unknown()
  .transform((v) => {
    if (typeof v === 'boolean') return v;
    if (v === 'true' || v === '1') return true;
    if (v === 'false' || v === '0') return false;
    return null;
  })
  .nullable();

/**
 * Zod schema for a PumpPortal trade event.
 *
 * PumpPortal uses inconsistent field names across event types, so the schema
 * accepts multiple variants per field (camelCase, snake_case, alternate names)
 * via a preprocess step that normalizes to canonical field names.
 */
const TradeEventSchema = z
  .object({
    mint: z.string(),
    solAmount: finiteNumber.optional(),
    tokenAmount: finiteNumber.optional(),
    marketCapSol: finiteNumber.optional(),
    isBuy: coercedBoolean.optional(),
  })
  .transform((data) => ({
    mint: data.mint,
    solAmount: data.solAmount ?? null,
    tokenAmount: data.tokenAmount ?? null,
    marketCapSol: data.marketCapSol ?? null,
    isBuy: data.isBuy ?? null,
  }));

/** Picks the first defined value from a raw object for a set of candidate keys. */
const pick = (raw: Record<string, unknown>, ...keys: string[]): unknown => {
  for (const key of keys) {
    if (raw[key] !== undefined) return raw[key];
  }

  return undefined;
};

/** Normalizes PumpPortal's inconsistent field names to canonical form. */
const normalize = (raw: Record<string, unknown>): Record<string, unknown> => ({
  mint: raw.mint,
  solAmount: pick(raw, 'solAmount', 'sol_amount', 'vSolInBondingCurve'),
  tokenAmount: pick(raw, 'tokenAmount', 'token_amount', 'vTokensInBondingCurve'),
  marketCapSol: pick(raw, 'marketCapSol', 'market_cap_sol'),
  isBuy: pick(raw, 'isBuy', 'is_buy') ?? (typeof raw.txType === 'string' ? raw.txType === 'buy' : undefined),
});

export type ParsedTradeEvent = z.output<typeof TradeEventSchema>;

/**
 * Parses a raw PumpPortal trade event into a typed {@link ParsedTradeEvent}.
 *
 * Returns `null` if the event is missing a `mint` field or fails validation.
 */
export const parseTradeEvent = (raw: Record<string, unknown>): ParsedTradeEvent | null => {
  const result = TradeEventSchema.safeParse(normalize(raw));
  return result.success ? result.data : null;
};
