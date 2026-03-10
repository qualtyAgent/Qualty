import { extractDisplayHandle, extractTwitterHandle } from '../../src/utils/twitter';

// ====================================================================
// extractDisplayHandle()
// ====================================================================

describe('extractDisplayHandle()', () => {
  test('extracts @handle from x.com URL', () => {
    expect(extractDisplayHandle('https://x.com/elonmusk')).toBe('@elonmusk');
  });

  test('extracts @handle from twitter.com URL', () => {
    expect(extractDisplayHandle('https://twitter.com/elonmusk')).toBe('@elonmusk');
  });

  test('handles www. prefix', () => {
    expect(extractDisplayHandle('https://www.x.com/elonmusk')).toBe('@elonmusk');
  });

  test('strips existing @ in URL path', () => {
    expect(extractDisplayHandle('https://x.com/@handle')).toBe('@handle');
  });

  test('returns raw string unchanged when not a Twitter URL', () => {
    expect(extractDisplayHandle('elonmusk')).toBe('elonmusk');
  });
});

// ====================================================================
// extractTwitterHandle()
// ====================================================================

describe('extractTwitterHandle()', () => {
  // ---- Profile URLs (returns handle) ----

  test('extracts handle from x.com URL', () => {
    expect(extractTwitterHandle('https://x.com/elonmusk')).toBe('elonmusk');
  });

  test('extracts handle from twitter.com URL', () => {
    expect(extractTwitterHandle('https://twitter.com/elonmusk')).toBe('elonmusk');
  });

  test('extracts handle from URL with www prefix', () => {
    expect(extractTwitterHandle('https://www.x.com/elonmusk')).toBe('elonmusk');
  });

  test('strips @ prefix in URL path', () => {
    expect(extractTwitterHandle('https://x.com/@elonmusk')).toBe('elonmusk');
  });

  test('lowercases the handle', () => {
    expect(extractTwitterHandle('https://x.com/ElonMusk')).toBe('elonmusk');
  });

  // ---- Raw handle inputs ----

  test('extracts handle from raw @handle', () => {
    expect(extractTwitterHandle('@SomeHandle')).toBe('somehandle');
  });

  test('extracts handle from bare string', () => {
    expect(extractTwitterHandle('elonmusk')).toBe('elonmusk');
  });

  // ---- Platform pages (returns null) ----

  test('returns null for community URL (x.com/i/communities/...)', () => {
    expect(extractTwitterHandle('https://x.com/i/communities/1234567890')).toBeNull();
  });

  test('returns null for search page', () => {
    expect(extractTwitterHandle('https://x.com/search')).toBeNull();
  });

  test('returns null for home page', () => {
    expect(extractTwitterHandle('https://x.com/home')).toBeNull();
  });

  test('returns null for settings page', () => {
    expect(extractTwitterHandle('https://x.com/settings')).toBeNull();
  });

  test('returns null for intent page', () => {
    expect(extractTwitterHandle('https://x.com/intent/tweet')).toBeNull();
  });

  // ---- Handle validation rules ----

  test('returns null for purely numeric handle (raw input)', () => {
    expect(extractTwitterHandle('12345')).toBeNull();
    expect(extractTwitterHandle('@99999')).toBeNull();
  });

  test('returns null for purely numeric handle in URL', () => {
    expect(extractTwitterHandle('https://x.com/12345')).toBeNull();
  });

  test('accepts handles with mixed digits and letters', () => {
    expect(extractTwitterHandle('token123')).toBe('token123');
    expect(extractTwitterHandle('https://x.com/abc123')).toBe('abc123');
  });

  test('accepts handles with underscores', () => {
    expect(extractTwitterHandle('my_token')).toBe('my_token');
    expect(extractTwitterHandle('_lead')).toBe('_lead');
    expect(extractTwitterHandle('trail_')).toBe('trail_');
  });

  test('returns null for handle exceeding 15 characters', () => {
    expect(extractTwitterHandle('abcdefghijklmnop')).toBeNull(); // 16 chars
    expect(extractTwitterHandle('https://x.com/abcdefghijklmnop')).toBeNull();
  });

  test('accepts handle at exactly 15 characters', () => {
    expect(extractTwitterHandle('abcdefghijklmno')).toBe('abcdefghijklmno'); // 15 chars
    expect(extractTwitterHandle('https://x.com/abcdefghijklmno')).toBe('abcdefghijklmno');
  });

  test('accepts short legacy handles (1-3 chars)', () => {
    expect(extractTwitterHandle('https://x.com/AP')).toBe('ap');
    expect(extractTwitterHandle('https://x.com/WSJ')).toBe('wsj');
    expect(extractTwitterHandle('a')).toBe('a');
  });

  test('returns null for handles with special characters', () => {
    expect(extractTwitterHandle('my-handle')).toBeNull();
    expect(extractTwitterHandle('my.handle')).toBeNull();
    expect(extractTwitterHandle('my handle')).toBeNull();
  });

  // ---- Invalid inputs (returns null) ----

  test('returns null for non-Twitter URL', () => {
    expect(extractTwitterHandle('https://example.com/foo')).toBeNull();
  });

  test('returns null for empty string', () => {
    expect(extractTwitterHandle('')).toBeNull();
  });

  // ---- Additional platform pages ----

  test('returns null for tos/privacy/login platform pages', () => {
    expect(extractTwitterHandle('https://x.com/tos')).toBeNull();
    expect(extractTwitterHandle('https://x.com/privacy')).toBeNull();
    expect(extractTwitterHandle('https://x.com/login')).toBeNull();
  });

  // ---- Case insensitivity ----

  test('is case-insensitive for platform page detection', () => {
    expect(extractTwitterHandle('https://x.com/Search')).toBeNull();
    expect(extractTwitterHandle('https://x.com/HOME')).toBeNull();
  });
});
