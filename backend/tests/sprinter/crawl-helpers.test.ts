import {
  discoverLinks,
  prioritizeUrls,
  getUrlPriority,
  buildProbeUrls,
  PROBE_PATHS,
} from '../../src/sprinter/utils/crawl-helpers';

describe('discoverLinks', () => {
  const base = 'https://example.com';

  test('extracts internal links from href attributes', () => {
    const html = '<a href="/about">About</a><a href="/docs">Docs</a>';

    const links = discoverLinks(html, base);

    expect(links).toContain('https://example.com/about');
    expect(links).toContain('https://example.com/docs');
  });

  test('resolves hash-only links against the base URL', () => {
    const html = '<a href="#intro">Intro</a><a href="#faq">FAQ</a>';

    const links = discoverLinks(html, base);

    expect(links).toContain('https://example.com/#intro');
    expect(links).toContain('https://example.com/#faq');
  });

  test('deduplicates identical links', () => {
    const html = '<a href="/about">About</a><a href="/about">About Us</a>';

    const links = discoverLinks(html, base);

    const aboutLinks = links.filter((l) => l.includes('/about'));
    expect(aboutLinks).toHaveLength(1);
  });

  test('skips empty href and bare # links', () => {
    const html = '<a href="">Empty</a><a href="#">Top</a>';

    const links = discoverLinks(html, base);

    expect(links).toHaveLength(0);
  });

  test('skips external links (different hostname)', () => {
    const html = '<a href="https://other-site.com/page">External</a>';

    const links = discoverLinks(html, base);

    expect(links).toHaveLength(0);
  });

  test('skips asset files (images, CSS, JS)', () => {
    const html = `
      <a href="/logo.png">Logo</a>
      <a href="/style.css">CSS</a>
      <a href="/app.js">JS</a>
    `;

    const links = discoverLinks(html, base);

    expect(links).toHaveLength(0);
  });

  test('handles single-quoted hrefs', () => {
    const html = "<a href='/about'>About</a>";

    const links = discoverLinks(html, base);

    expect(links).toContain('https://example.com/about');
  });

  test('returns empty array for HTML with no links', () => {
    const html = '<p>No links here</p>';

    const links = discoverLinks(html, base);

    expect(links).toEqual([]);
  });

  test('handles invalid base URL gracefully for hash links', () => {
    const html = '<a href="#section">Section</a>';

    // Invalid base — the catch block swallows the error
    const links = discoverLinks(html, 'not a url');

    expect(links).toEqual([]);
  });
});

describe('getUrlPriority', () => {
  test('returns 10 for high-priority paths (docs, about, token, etc.)', () => {
    expect(getUrlPriority('https://example.com/docs')).toBe(10);
    expect(getUrlPriority('https://example.com/about')).toBe(10);
    expect(getUrlPriority('https://example.com/tokenomics')).toBe(10);
    expect(getUrlPriority('https://example.com/contract')).toBe(10);
    expect(getUrlPriority('https://example.com/faq')).toBe(10);
    expect(getUrlPriority('https://example.com/wiki')).toBe(10);
  });

  test('returns 5 for shallow paths (depth <= 1)', () => {
    expect(getUrlPriority('https://example.com/page')).toBe(5);
    expect(getUrlPriority('https://example.com/')).toBe(5);
  });

  test('returns 1 for deep paths without priority segments', () => {
    expect(getUrlPriority('https://example.com/a/b/c')).toBe(1);
  });

  test('returns 0 for invalid URLs', () => {
    expect(getUrlPriority('not a url')).toBe(0);
  });
});

describe('prioritizeUrls', () => {
  test('sorts high-priority URLs before low-priority ones', () => {
    const urls = ['https://example.com/random/deep/page', 'https://example.com/about', 'https://example.com/page'];

    const sorted = prioritizeUrls(urls);

    // about (10) > page (5) > random/deep/page (1)
    expect(sorted[0]).toBe('https://example.com/about');
    expect(sorted[sorted.length - 1]).toBe('https://example.com/random/deep/page');
  });

  test('does not mutate the original array', () => {
    const urls = ['https://example.com/z', 'https://example.com/about'];
    const original = [...urls];

    prioritizeUrls(urls);

    expect(urls).toEqual(original);
  });
});

describe('buildProbeUrls', () => {
  test('generates URLs for all probe paths', () => {
    const probes = buildProbeUrls('https://example.com/some/path');

    expect(probes).toHaveLength(PROBE_PATHS.length);
    // Should use the origin, not the full path
    for (const probe of probes) {
      expect(probe).toMatch(/^https:\/\/example\.com\//);
    }
    expect(probes).toContain('https://example.com/docs');
    expect(probes).toContain('https://example.com/about');
  });

  test('returns empty array for invalid URL', () => {
    const probes = buildProbeUrls('not a url');

    expect(probes).toEqual([]);
  });
});
