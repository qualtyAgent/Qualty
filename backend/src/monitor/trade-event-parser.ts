import { Logger } from '@nestjs/common';

import { ParsedTradeEvent } from '../types/monitor';

const logger = new Logger('TradeEventParser');

/** Whether we've already logged the raw shape of a trade event. */
let hasLoggedRawShape = false;

/** Safely extracts a finite number from an unknown value. */
const toNumber = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

/** Safely extracts a boolean from an unknown value. */
const toBoolean = (value: unknown): boolean | null => {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return null;
};

/**
 * Parses a raw PumpPortal trade event into a typed {@link ParsedTradeEvent}.
 *
 * Best-effort: only `mint` is required (returns `null` without it).
 * All other fields are extracted if present but default to `null`.
 *
 * @param raw - The parsed JSON object from the PumpPortal WebSocket.
 * @returns Parsed event or `null` if `mint` is missing.
 */
export const parseTradeEvent = (raw: Record<string, unknown>): ParsedTradeEvent | null => {
  const mint = raw.mint;
  if (!mint || typeof mint !== 'string') return null;

  if (!hasLoggedRawShape) {
    hasLoggedRawShape = true;
    logger.log(`First trade event raw shape: ${JSON.stringify(raw)}`);
  }

  return {
    mint,
    solAmount: toNumber(raw.solAmount) ?? toNumber(raw.sol_amount) ?? toNumber(raw.vSolInBondingCurve),
    tokenAmount: toNumber(raw.tokenAmount) ?? toNumber(raw.token_amount) ?? toNumber(raw.vTokensInBondingCurve),
    marketCapSol: toNumber(raw.marketCapSol) ?? toNumber(raw.market_cap_sol),
    isBuy:
      toBoolean(raw.isBuy) ?? toBoolean(raw.is_buy) ?? (typeof raw.txType === 'string' ? raw.txType === 'buy' : null),
  };
};
