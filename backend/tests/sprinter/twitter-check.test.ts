import { runTwitterCheck } from '../../src/sprinter/checks/twitter-check';
import { PageData } from '../../src/sprinter/sprinter.types';

// ====================================================================
// Helper factories
// ====================================================================

/** Builds a minimal PageData with defaults. */
const makePage = (overrides: Partial<PageData> = {}): PageData => ({
  innerText: '',
  html: '',
  url: 'https://example.com',
  ...overrides,
});

/** Builds page HTML containing a Twitter/X link. */
const pageWithTwitterLink = (handle: string, pageUrl = 'https://example.com'): PageData =>
  makePage({
    html: `<a href="https://x.com/${handle}">Follow us</a>`,
    url: pageUrl,
  });

describe('runTwitterCheck', () => {
  // ============================
  // No metadata
  // ============================

  describe('no metadata', () => {
    test('returns not_found when token has no Twitter URL', () => {
      const pages = [pageWithTwitterLink('sometoken')];

      const result = runTwitterCheck(pages, undefined);

      expect(result.type).toBe('social_twitter');
      expect(result.status).toBe('not_found');
      expect(result.summary).toContain('no Twitter/X in its metadata');
    });

    test('returns not_found when expected Twitter URL is unparseable', () => {
      // A URL that extractTwitterHandle can't parse as a handle
      const result = runTwitterCheck([], 'https://x.com/search');

      expect(result.status).toBe('not_found');
      expect(result.summary).toContain('Could not parse');
    });
  });

  // ============================
  // Match
  // ============================

  describe('match', () => {
    test('detects matching x.com link', () => {
      const pages = [pageWithTwitterLink('testtoken', 'https://example.com/about')];

      const result = runTwitterCheck(pages, 'https://x.com/testtoken');

      expect(result.status).toBe('match');
      expect(result.expected).toBe('testtoken');
      expect(result.found).toBe('testtoken');
      expect(result.foundOnUrl).toBe('https://example.com/about');
    });

    test('match is case-insensitive', () => {
      const pages = [pageWithTwitterLink('TestToken')];

      const result = runTwitterCheck(pages, 'https://x.com/testtoken');

      expect(result.status).toBe('match');
    });

    test('detects matching twitter.com link', () => {
      const pages = [
        makePage({
          html: '<a href="https://twitter.com/testtoken">Twitter</a>',
        }),
      ];

      const result = runTwitterCheck(pages, 'https://x.com/testtoken');

      expect(result.status).toBe('match');
    });

    test('finds match on second page when first has no links', () => {
      const pages = [
        makePage({ html: '<p>No links here</p>' }),
        pageWithTwitterLink('testtoken', 'https://example.com/docs'),
      ];

      const result = runTwitterCheck(pages, 'https://x.com/testtoken');

      expect(result.status).toBe('match');
      expect(result.foundOnUrl).toBe('https://example.com/docs');
    });
  });

  // ============================
  // Mismatch
  // ============================

  describe('mismatch', () => {
    test('flags when site links to a different Twitter handle', () => {
      const pages = [pageWithTwitterLink('differenthandle', 'https://example.com')];

      const result = runTwitterCheck(pages, 'https://x.com/testtoken');

      expect(result.status).toBe('mismatch');
      expect(result.expected).toBe('testtoken');
      expect(result.found).toBe('differenthandle');
      expect(result.foundOnUrl).toBe('https://example.com');
      expect(result.summary).toContain("doesn't match");
    });

    test('reports mismatch even when multiple different handles exist', () => {
      const pages = [
        makePage({
          html: `
            <a href="https://x.com/wrong1">X</a>
            <a href="https://x.com/wrong2">Twitter</a>
          `,
        }),
      ];

      const result = runTwitterCheck(pages, 'https://x.com/testtoken');

      expect(result.status).toBe('mismatch');
      // Should report the first one found
      expect(result.found).toBe('wrong1');
    });
  });

  // ============================
  // Not found
  // ============================

  describe('not found', () => {
    test('returns not_found when no Twitter links on any page', () => {
      const pages = [
        makePage({ html: '<a href="https://discord.gg/test">Discord</a>' }),
        makePage({ html: '<a href="https://t.me/test">Telegram</a>' }),
      ];

      const result = runTwitterCheck(pages, 'https://x.com/testtoken');

      expect(result.status).toBe('not_found');
      expect(result.expected).toBe('testtoken');
      expect(result.summary).toContain('No Twitter/X links found');
    });

    test('returns not_found with empty pages array', () => {
      const result = runTwitterCheck([], 'https://x.com/testtoken');

      expect(result.status).toBe('not_found');
    });

    test('reports mismatch for unparseable Twitter links (intent, search, etc.)', () => {
      // x.com/intent is extracted as a link (matches the href regex) but
      // extractTwitterHandle returns null for it. The check still reports
      // mismatch because Twitter links were found but none matched.
      const pages = [
        makePage({
          html: '<a href="https://x.com/intent/tweet?text=hello">Share</a>',
        }),
      ];

      const result = runTwitterCheck(pages, 'https://x.com/testtoken');

      expect(result.status).toBe('mismatch');
      // found falls back to the raw href since the handle can't be parsed
      expect(result.found).toBe('https://x.com/intent/tweet?text=hello');
    });
  });
});
