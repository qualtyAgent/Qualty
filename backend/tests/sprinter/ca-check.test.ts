import { runCaCheck } from '../../src/sprinter/checks/ca-check';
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

// A realistic Solana address for testing
const CA = '7akWfGxQiGTPdRLg5QZJ3cBD8N8ds9kkST1Xpcspump';

describe('runCaCheck', () => {
  // ============================
  // Exact match
  // ============================

  describe('exact match', () => {
    test('detects CA in visible text', () => {
      const pages = [makePage({ innerText: `Contract: ${CA}`, url: 'https://example.com/about' })];

      const result = runCaCheck(pages, CA);

      expect(result.type).toBe('ca');
      expect(result.status).toBe('match');
      expect(result.found).toBe(CA);
      expect(result.foundOnUrl).toBe('https://example.com/about');
    });

    test('detects CA in raw HTML (e.g. data attribute)', () => {
      const pages = [makePage({ html: `<div data-ca="${CA}"></div>` })];

      const result = runCaCheck(pages, CA);

      expect(result.status).toBe('match');
      expect(result.found).toBe(CA);
    });

    test('prefers exact match over truncated match on earlier page', () => {
      // Page 1 has truncated, page 2 has exact — exact should win
      const prefix = CA.slice(0, 4);
      const suffix = CA.slice(-4);
      const pages = [
        makePage({ innerText: `${prefix}...${suffix}`, url: 'https://example.com' }),
        makePage({ innerText: CA, url: 'https://example.com/about' }),
      ];

      const result = runCaCheck(pages, CA);

      expect(result.status).toBe('match');
      expect(result.found).toBe(CA);
      expect(result.foundOnUrl).toBe('https://example.com/about');
    });

    test('returns immediately on exact match (first page wins)', () => {
      const pages = [
        makePage({ innerText: CA, url: 'https://example.com' }),
        makePage({ innerText: CA, url: 'https://example.com/docs' }),
      ];

      const result = runCaCheck(pages, CA);

      // Should be the first page, not the second
      expect(result.foundOnUrl).toBe('https://example.com');
    });
  });

  // ============================
  // Truncated match
  // ============================

  describe('truncated match', () => {
    test('detects truncated CA with dots (7akW...pump)', () => {
      const prefix = CA.slice(0, 4);
      const suffix = CA.slice(-4);
      const pages = [makePage({ innerText: `${prefix}...${suffix}`, url: 'https://example.com/token' })];

      const result = runCaCheck(pages, CA);

      expect(result.status).toBe('match');
      expect(result.summary).toContain('Truncated');
      expect(result.found).toBe(`${prefix}...${suffix}`);
      expect(result.foundOnUrl).toBe('https://example.com/token');
    });

    test('detects truncated CA with double unicode ellipsis (7akW……pump)', () => {
      // The regex requires 2-6 chars from [. | …], so a single ellipsis
      // doesn't match — but two ellipses do.
      const prefix = CA.slice(0, 4);
      const suffix = CA.slice(-4);
      const pages = [makePage({ innerText: `${prefix}\u2026\u2026${suffix}` })];

      const result = runCaCheck(pages, CA);

      expect(result.status).toBe('match');
    });

    test('detects truncated CA in HTML (not just innerText)', () => {
      const prefix = CA.slice(0, 4);
      const suffix = CA.slice(-4);
      const pages = [makePage({ html: `<span>${prefix}....${suffix}</span>` })];

      const result = runCaCheck(pages, CA);

      expect(result.status).toBe('match');
    });
  });

  // ============================
  // Mismatch (different CA)
  // ============================

  describe('mismatch', () => {
    test('flags when a different Solana address is found', () => {
      // A different 44-char base58 address
      const differentCa = 'BfZkJ9t6Zxg3FsYGPAyQFGPbYMK3QqS7hSxBvxJpump';
      const pages = [makePage({ innerText: `Contract: ${differentCa}`, url: 'https://example.com' })];

      const result = runCaCheck(pages, CA);

      expect(result.status).toBe('mismatch');
      expect(result.expected).toBe(CA);
      expect(result.found).toBe(differentCa);
      expect(result.summary).toContain('Different');
    });

    test('prefers truncated match over mismatch', () => {
      // Page 1 has a different CA, page 2 has our truncated CA
      const differentCa = 'BfZkJ9t6Zxg3FsYGPAyQFGPbYMK3QqS7hSxBvxJpump';
      const prefix = CA.slice(0, 4);
      const suffix = CA.slice(-4);
      const pages = [
        makePage({ innerText: differentCa, url: 'https://example.com' }),
        makePage({ innerText: `${prefix}...${suffix}`, url: 'https://example.com/about' }),
      ];

      const result = runCaCheck(pages, CA);

      // Truncated match should win over mismatch
      expect(result.status).toBe('match');
    });
  });

  // ============================
  // Not found
  // ============================

  describe('not found', () => {
    test('returns not_found when no Solana addresses on any page', () => {
      const pages = [
        makePage({ innerText: 'Welcome to our DeFi protocol!' }),
        makePage({ innerText: 'Read the docs at /docs' }),
      ];

      const result = runCaCheck(pages, CA);

      expect(result.status).toBe('not_found');
      expect(result.expected).toBe(CA);
      expect(result.summary).toContain('not found');
    });

    test('returns not_found with empty pages array', () => {
      const result = runCaCheck([], CA);

      expect(result.status).toBe('not_found');
    });
  });
});
