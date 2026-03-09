import { normalizeCrawlUrl, resolveInternalUrl } from '../../src/sprinter/utils/normalize';

describe('normalizeCrawlUrl', () => {
  test('lowercases pathname and hash', () => {
    const result = normalizeCrawlUrl('https://example.com/Docs#Token');

    expect(result).toBe('https://example.com/docs#token');
  });

  test('strips trailing slashes', () => {
    const result = normalizeCrawlUrl('https://example.com/page/');

    expect(result).toBe('https://example.com/page');
  });

  test('strips UTM and ref tracking params', () => {
    const result = normalizeCrawlUrl('https://example.com/page?utm_source=twitter&utm_medium=social&ref=abc');

    expect(result).toBe('https://example.com/page');
  });

  test('preserves non-tracking query params', () => {
    const result = normalizeCrawlUrl('https://example.com/page?tab=overview');

    expect(result).toContain('tab=overview');
  });

  test('preserves hash fragments (different hashes = different SPA content)', () => {
    const a = normalizeCrawlUrl('https://example.com/docs#intro');
    const b = normalizeCrawlUrl('https://example.com/docs#faq');

    expect(a).not.toBe(b);
    expect(a).toContain('#intro');
    expect(b).toContain('#faq');
  });

  test('handles invalid URLs gracefully (falls back to lowercase + strip trailing slash)', () => {
    const result = normalizeCrawlUrl('not a url/');

    expect(result).toBe('not a url');
  });
});

describe('resolveInternalUrl', () => {
  const base = 'https://example.com/page';

  test('resolves relative paths against the base', () => {
    const result = resolveInternalUrl('/about', base);

    expect(result).toBe('https://example.com/about');
  });

  test('resolves absolute same-origin URLs', () => {
    const result = resolveInternalUrl('https://example.com/docs', base);

    expect(result).toBe('https://example.com/docs');
  });

  test('returns null for external URLs (different hostname)', () => {
    const result = resolveInternalUrl('https://other-site.com/page', base);

    expect(result).toBeNull();
  });

  test('returns null for non-http protocols (mailto, tel, javascript)', () => {
    expect(resolveInternalUrl('mailto:test@example.com', base)).toBeNull();
    expect(resolveInternalUrl('tel:+1234567890', base)).toBeNull();
    expect(resolveInternalUrl('javascript:void(0)', base)).toBeNull();
  });

  test('returns null for asset files', () => {
    expect(resolveInternalUrl('/logo.png', base)).toBeNull();
    expect(resolveInternalUrl('/style.css', base)).toBeNull();
    expect(resolveInternalUrl('/app.js', base)).toBeNull();
    expect(resolveInternalUrl('/font.woff2', base)).toBeNull();
    expect(resolveInternalUrl('/video.mp4', base)).toBeNull();
    expect(resolveInternalUrl('/doc.pdf', base)).toBeNull();
  });

  test('returns null when base URL is invalid', () => {
    const result = resolveInternalUrl('/about', 'not a url');

    expect(result).toBeNull();
  });
});
