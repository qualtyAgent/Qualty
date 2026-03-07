import { extractDisplayHandle, isTwitterProfileUrl } from '../../src/utils/twitter';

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
// isTwitterProfileUrl()
// ====================================================================

describe('isTwitterProfileUrl()', () => {
  test('returns true for x.com profile URL', () => {
    expect(isTwitterProfileUrl('https://x.com/elonmusk')).toBe(true);
  });

  test('returns true for twitter.com profile URL', () => {
    expect(isTwitterProfileUrl('https://twitter.com/elonmusk')).toBe(true);
  });

  test('returns true for profile URL with www prefix', () => {
    expect(isTwitterProfileUrl('https://www.x.com/elonmusk')).toBe(true);
  });

  test('returns true for profile URL with @ prefix in path', () => {
    expect(isTwitterProfileUrl('https://x.com/@elonmusk')).toBe(true);
  });

  test('returns false for community URL (x.com/i/communities/...)', () => {
    expect(isTwitterProfileUrl('https://x.com/i/communities/1234567890')).toBe(false);
  });

  test('returns false for search page', () => {
    expect(isTwitterProfileUrl('https://x.com/search')).toBe(false);
  });

  test('returns false for home page', () => {
    expect(isTwitterProfileUrl('https://x.com/home')).toBe(false);
  });

  test('returns false for settings page', () => {
    expect(isTwitterProfileUrl('https://x.com/settings')).toBe(false);
  });

  test('returns false for intent page', () => {
    expect(isTwitterProfileUrl('https://x.com/intent/tweet')).toBe(false);
  });

  test('returns false for non-Twitter URL', () => {
    expect(isTwitterProfileUrl('https://example.com/foo')).toBe(false);
  });

  test('returns false for empty string', () => {
    expect(isTwitterProfileUrl('')).toBe(false);
  });

  test('is case-insensitive for path segments', () => {
    expect(isTwitterProfileUrl('https://x.com/Search')).toBe(false);
    expect(isTwitterProfileUrl('https://x.com/HOME')).toBe(false);
  });
});
