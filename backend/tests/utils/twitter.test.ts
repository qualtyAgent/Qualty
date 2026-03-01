import { extractDisplayHandle, isTwitterUrl } from '../../src/utils/twitter';

// ====================================================================
// isTwitterUrl()
// ====================================================================

describe('isTwitterUrl()', () => {
  test('returns true for https://x.com/handle', () => {
    expect(isTwitterUrl('https://x.com/elonmusk')).toBe(true);
  });

  test('returns true for https://twitter.com/handle', () => {
    expect(isTwitterUrl('https://twitter.com/elonmusk')).toBe(true);
  });

  test('returns true for http:// variant', () => {
    expect(isTwitterUrl('http://x.com/elonmusk')).toBe(true);
  });

  test('returns true for www. prefix', () => {
    expect(isTwitterUrl('https://www.x.com/elonmusk')).toBe(true);
  });

  test('returns false for random string', () => {
    expect(isTwitterUrl('random string')).toBe(false);
  });

  test('returns false for other domain', () => {
    expect(isTwitterUrl('https://github.com/user')).toBe(false);
  });
});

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
    // Some URLs include @ in the path: x.com/@handle
    expect(extractDisplayHandle('https://x.com/@handle')).toBe('@handle');
  });

  test('returns raw string unchanged when not a Twitter URL', () => {
    expect(extractDisplayHandle('elonmusk')).toBe('elonmusk');
  });
});
