import { extractDisplayHandle } from '../../src/utils/twitter';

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
