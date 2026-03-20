import { ensureProtocol, hasProtocol } from '../../src/utils/url';

describe('hasProtocol', () => {
  it('returns true for https://', () => {
    expect(hasProtocol('https://example.com')).toBe(true);
  });

  it('returns true for http://', () => {
    expect(hasProtocol('http://example.com')).toBe(true);
  });

  it('returns false for bare domain', () => {
    expect(hasProtocol('example.com')).toBe(false);
  });

  it('returns false for string starting with http but not a protocol', () => {
    expect(hasProtocol('httpevil.com')).toBe(false);
  });

  it('returns false for empty string', () => {
    expect(hasProtocol('')).toBe(false);
  });
});

describe('ensureProtocol', () => {
  it('returns https:// URL unchanged', () => {
    expect(ensureProtocol('https://example.com')).toBe('https://example.com');
  });

  it('returns http:// URL unchanged', () => {
    expect(ensureProtocol('http://example.com')).toBe('http://example.com');
  });

  it('prepends https:// to bare domain', () => {
    expect(ensureProtocol('example.com')).toBe('https://example.com');
  });

  it('prepends https:// to string that starts with http but lacks ://', () => {
    expect(ensureProtocol('httpevil.com')).toBe('https://httpevil.com');
  });
});
