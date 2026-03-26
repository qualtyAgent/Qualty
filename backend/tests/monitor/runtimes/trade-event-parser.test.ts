import { parseTradeEvent } from '../../../src/monitor/runtimes/trade-event-parser';

describe('parseTradeEvent', () => {
  it('returns null when mint is missing', () => {
    expect(parseTradeEvent({})).toBeNull();
  });

  it('returns null when mint is not a string', () => {
    expect(parseTradeEvent({ mint: 123 })).toBeNull();
  });

  it('parses a minimal event with only mint', () => {
    const result = parseTradeEvent({ mint: 'TokenMint' });
    expect(result).toEqual({
      mint: 'TokenMint',
      solAmount: null,
      tokenAmount: null,
      marketCapSol: null,
      isBuy: null,
    });
  });

  it('parses camelCase field names', () => {
    const result = parseTradeEvent({
      mint: 'Token1',
      solAmount: 1.5,
      tokenAmount: 1000,
      marketCapSol: 42.5,
      isBuy: true,
    });
    expect(result).toEqual({
      mint: 'Token1',
      solAmount: 1.5,
      tokenAmount: 1000,
      marketCapSol: 42.5,
      isBuy: true,
    });
  });

  it('parses snake_case field names as fallback', () => {
    const result = parseTradeEvent({
      mint: 'Token2',
      sol_amount: 2.0,
      token_amount: 500,
      market_cap_sol: 100,
      is_buy: false,
    });
    expect(result!.solAmount).toBe(2.0);
    expect(result!.tokenAmount).toBe(500);
    expect(result!.marketCapSol).toBe(100);
    expect(result!.isBuy).toBe(false);
  });

  it('parses txType string for buy/sell', () => {
    expect(parseTradeEvent({ mint: 'T', txType: 'buy' })!.isBuy).toBe(true);
    expect(parseTradeEvent({ mint: 'T', txType: 'sell' })!.isBuy).toBe(false);
  });

  it('parses string boolean values', () => {
    expect(parseTradeEvent({ mint: 'T', isBuy: 'true' })!.isBuy).toBe(true);
    expect(parseTradeEvent({ mint: 'T', isBuy: 'false' })!.isBuy).toBe(false);
  });

  it('parses numeric strings', () => {
    const result = parseTradeEvent({ mint: 'T', marketCapSol: '42.5' });
    expect(result!.marketCapSol).toBe(42.5);
  });

  it('returns null for non-finite numbers', () => {
    const result = parseTradeEvent({ mint: 'T', marketCapSol: NaN });
    expect(result!.marketCapSol).toBeNull();
  });

  it('returns null for non-numeric/non-string values', () => {
    const result = parseTradeEvent({ mint: 'T', marketCapSol: { nested: true }, isBuy: [1, 2] });
    expect(result!.marketCapSol).toBeNull();
    expect(result!.isBuy).toBeNull();
  });

  it('returns null for non-finite string values', () => {
    const result = parseTradeEvent({ mint: 'T', marketCapSol: 'not-a-number' });
    expect(result!.marketCapSol).toBeNull();
  });
});
