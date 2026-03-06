/**
 * Multi-page crawl engine for the Sprinter.
 *
 * Crawls an entire website: homepage first, then docs/about pages, then
 * everything else. Handles hash-routed SPAs by detecting navigation
 * elements in the DOM and iterating through hashes on the same tab.
 *
 * Supports early exit — the caller can signal "stop" (e.g. when the CA
 * is found) and all tabs will wind down.
 */

import { Logger } from '@nestjs/common';
import { BrowserContext, Page } from 'playwright';

import { PageData } from '../checks/ca-check';
import { normalizeCrawlUrl, resolveInternalUrl } from './normalize';

const logger = new Logger('SprinterCrawl');

/** Maximum number of pages (including hash-route extractions) across all tabs. */
const MAX_PAGES = 50;

/** Maximum number of parallel tabs for subpage crawling. */
const CONCURRENT_TABS = 5;

/** Timeout for each individual page navigation (ms). */
const PAGE_TIMEOUT_MS = 8_000;

/** Total time budget for the entire sprint (ms). */
export const SPRINT_TIMEOUT_MS = 60_000;

/**
 * High-value paths probed even if not discovered via links.
 * Ordered by priority — docs/about pages first since they're
 * most likely to contain CAs and social links.
 */
const PROBE_PATHS = ['/docs', '/documentation', '/about', '/tokenomics', '/token', '/contract', '/faq', '/wiki'];

/**
 * Path segments that indicate a "docs-like" high-priority page.
 * Used to sort the crawl queue so these pages are visited first.
 */
const HIGH_PRIORITY_SEGMENTS = ['doc', 'about', 'token', 'contract', 'faq', 'wiki'];

// ====================================================================
// Page extraction
// ====================================================================

/**
 * Waits for a page to finish rendering. Uses `networkidle` with a
 * safety cap — many sites never reach true idle (analytics, websockets),
 * so we race against a fixed timeout.
 */
const waitForRender = async (page: Page, timeoutMs = 1_500): Promise<void> => {
  await Promise.race([page.waitForLoadState('networkidle').catch(() => {}), page.waitForTimeout(timeoutMs)]);
};

/**
 * Extracts page data (innerText + full HTML) from a Playwright Page.
 * Runs a single `page.evaluate()` to minimize IPC round-trips.
 */
export const extractPageData = async (page: Page, url: string): Promise<PageData | null> => {
  try {
    const { innerText, html } = (await page.evaluate(`({
      innerText: document.body?.innerText ?? '',
      html: document.documentElement?.outerHTML ?? '',
    })`)) as { innerText: string; html: string };

    return { innerText, html, url };
  } catch (err) {
    logger.warn(`Failed to extract from ${url}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
};

// ====================================================================
// Link discovery (href-based)
// ====================================================================

/**
 * Extracts internal links from a page's HTML via `href` attributes.
 * Returns deduplicated absolute URLs (including those with hash fragments).
 */
export const discoverLinks = (html: string, baseUrl: string): string[] => {
  const seen = new Set<string>();
  const links: string[] = [];

  const hrefRegex = /href=["']([^"']*?)["']/gi;
  let match: RegExpExecArray | null;

  while ((match = hrefRegex.exec(html)) !== null) {
    const href = match[1];
    if (!href || href === '#') continue;

    // Resolve pure hash links against the current page
    if (href.startsWith('#')) {
      try {
        const base = new URL(baseUrl);
        const withHash = `${base.origin}${base.pathname}${href}`;
        if (!seen.has(withHash)) {
          seen.add(withHash);
          links.push(withHash);
        }
      } catch {
        /* invalid base */
      }
      continue;
    }

    const resolved = resolveInternalUrl(href, baseUrl);
    if (!resolved) continue;

    if (!seen.has(resolved)) {
      seen.add(resolved);
      links.push(resolved);
    }
  }

  return links;
};

// ====================================================================
// Hash route detection (click-based)
// ====================================================================

/**
 * Selector that targets clickable sidebar/nav items. Covers multiple UI
 * library patterns — shadcn, Radix, MUI, Chakra, generic sidebars, and
 * standard hash links. Broader is better here: if a click doesn't change
 * the hash, we just skip it (no harm done).
 */
const NAV_BUTTON_SELECTOR = [
  // Shadcn/Radix sidebar pattern
  '[data-sidebar="menu-button"]',
  // Semantic nav containers — buttons, links, and menu items inside them
  'nav button',
  'nav a[href^="#"]',
  '[role="navigation"] button',
  '[role="navigation"] a[href^="#"]',
  // Generic sidebar/menu containers (class-based, covers most UI libraries)
  '[class*="sidebar" i] button',
  '[class*="sidebar" i] a[href^="#"]',
  '[class*="side-menu" i] button',
  '[class*="menu-list" i] button',
  // Role-based clickable items (tabs, menu items — common in MUI, Chakra)
  '[role="tab"]',
  '[role="menuitem"]',
  // Standalone hash links anywhere on the page (not just inside nav)
  'a[href^="#"]',
].join(', ');

/**
 * Discovers hash-based routes by clicking sidebar/nav buttons and observing
 * hash changes. Many SPAs (React, Next.js) use `<button onClick>` for
 * navigation instead of `<a href="#...">`, so the only reliable way to
 * discover hash routes is to actually click each button and read
 * `window.location.hash` after the SPA re-renders.
 *
 * For each unique hash discovered, extracts the page content. This runs
 * on the same tab — no HTTP round-trips, just client-side re-renders.
 *
 * @returns Array of PageData entries, one per discovered hash route.
 */
const crawlHashRoutes = async (
  page: Page,
  baseUrl: string,
  visited: Set<string>,
  deadline: number,
  maxPages: number,
  currentCount: () => number,
  shouldStop: () => boolean,
): Promise<PageData[]> => {
  const results: PageData[] = [];

  // Count how many clickable items exist in nav/sidebar containers.
  // Cap at 30 to avoid spending too long on pages with many buttons.
  const MAX_CLICKS = 30;
  const rawCount = await page
    .locator(NAV_BUTTON_SELECTOR)
    .count()
    .catch(() => 0);
  const buttonCount = Math.min(rawCount, MAX_CLICKS);
  if (buttonCount === 0) return results;

  // Record the initial page origin + pathname and hash so we can detect
  // whether a click navigated away (bad) or just changed the hash (good).
  const baseOriginPath = (() => {
    try {
      const u = new URL(baseUrl);
      return `${u.origin}${u.pathname}`;
    } catch {
      return baseUrl.split('#')[0];
    }
  })();
  const initialHash = (await page.evaluate('window.location.hash').catch(() => '')) as string;

  for (let i = 0; i < buttonCount; i++) {
    if (shouldStop()) break;
    if (Date.now() >= deadline) break;
    if (currentCount() + results.length >= maxPages) break;

    try {
      // Click the i-th nav button — use nth() to get a stable reference
      const btn = page.locator(NAV_BUTTON_SELECTOR).nth(i);

      // Skip if not visible (collapsed sections, mobile-only menus)
      if (!(await btn.isVisible().catch(() => false))) continue;

      await btn.click({ timeout: 2_000 });
      // Wait for the SPA to re-render after the click — hash changes are
      // client-side state updates with no network round-trip, 250ms is plenty.
      await page.waitForTimeout(250);

      // If the click navigated to a different page entirely, stop
      // clicking — the remaining button references are stale anyway.
      const currentUrl = page.url();
      if (!currentUrl.startsWith(baseOriginPath)) break;

      // Read the hash that the click produced
      const newHash = (await page.evaluate('window.location.hash')) as string;
      // Skip if no hash or same as initial (button didn't navigate)
      if (!newHash || newHash === '#' || newHash === initialHash) continue;

      // Build full URL for deduplication
      const hashUrl = `${baseOriginPath}${newHash}`;
      const norm = normalizeCrawlUrl(hashUrl);
      if (visited.has(norm)) continue;
      visited.add(norm);

      const data = await extractPageData(page, hashUrl);
      if (data) {
        results.push(data);
      }
    } catch {
      // Click or extraction failed — skip this button
    }
  }

  return results;
};

// ====================================================================
// URL prioritization
// ====================================================================

/**
 * Sorts URLs so high-value pages (docs, about, tokenomics) come first.
 * The homepage is always first (handled separately), so this only applies
 * to the crawl queue of subpages.
 */
const prioritizeUrls = (urls: string[]): string[] => {
  return [...urls].sort((a, b) => {
    const scoreA = getUrlPriority(a);
    const scoreB = getUrlPriority(b);
    return scoreB - scoreA; // Higher score = higher priority = earlier in array
  });
};

/** Returns a priority score for a URL. Higher = more important. */
const getUrlPriority = (url: string): number => {
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    // Docs-like pages get highest priority
    for (const seg of HIGH_PRIORITY_SEGMENTS) {
      if (pathname.includes(seg)) return 10;
    }
    // Root-level pages (one segment deep) are usually important
    const depth = pathname.split('/').filter(Boolean).length;
    if (depth <= 1) return 5;
    return 1;
  } catch {
    return 0;
  }
};

// ====================================================================
// Probe URL generation
// ====================================================================

/** Generates probe URLs for common subpaths that might contain CAs or social links. */
const buildProbeUrls = (baseUrl: string): string[] => {
  try {
    const base = new URL(baseUrl);
    return PROBE_PATHS.map((path) => `${base.origin}${path}`);
  } catch {
    return [];
  }
};

// ====================================================================
// Main crawl function
// ====================================================================

/** Result from crawlSite — page data + visited URLs + early-stop flag. */
export interface CrawlResult {
  pages: PageData[];
  visitedUrls: string[];
}

/** Options for fine-grained control over the crawl. */
export interface CrawlOptions {
  /** Callback to stream progress messages. */
  sendLog: (msg: string) => void;
  /** Absolute timestamp after which crawling stops. */
  deadline: number;
  /**
   * Called before each new page load — return `true` to signal the crawler
   * to stop. Checked frequently (before navigations and after extractions).
   */
  shouldStop: () => boolean;
  /**
   * Called every time a new page is extracted. The caller can use this to
   * run incremental checks on the growing page set and flip shouldStop.
   */
  onPage: (page: PageData) => void;
}

/**
 * Crawls a website starting from the homepage, discovering and visiting
 * subpages in parallel using multiple browser tabs. For hash-routed SPAs,
 * iterates through hash routes on the same tab.
 */
export const crawlSite = async (
  context: BrowserContext,
  startUrl: string,
  opts: CrawlOptions,
): Promise<CrawlResult> => {
  const { sendLog, deadline, shouldStop, onPage } = opts;
  const allPages: PageData[] = [];
  const visitedNormalized = new Set<string>();
  const visitedUrls: string[] = [];

  // Block fonts and media at the context level — saves 100-300ms per page
  // by preventing large font files and media from loading. Images and CSS
  // are kept since they're lightweight and needed for proper rendering.
  await context.route('**/*', (route) => {
    const type = route.request().resourceType();
    if (['font', 'media'].includes(type)) return route.abort();
    return route.continue();
  });

  /** Thread-safe page count (single-threaded JS — just reads array length). */
  const currentCount = (): number => allPages.length;

  // --- Phase 1: Load homepage ---
  sendLog('Loading homepage...');
  const homePage = await context.newPage();
  homePage.on('dialog', (dialog) => dialog.dismiss().catch(() => {}));

  try {
    await homePage.goto(startUrl, { waitUntil: 'load', timeout: 10_000 });
  } catch (err) {
    logger.warn(`Homepage load failed: ${err instanceof Error ? err.message : String(err)}`);
    await homePage.close().catch(() => {});
    return { pages: allPages, visitedUrls };
  }

  // Cloudflare challenge detection
  const title = await homePage.title().catch(() => '');
  if (title.toLowerCase().includes('just a moment')) {
    sendLog('Cloudflare challenge detected — site unreachable');
    await homePage.close().catch(() => {});
    return { pages: allPages, visitedUrls };
  }

  // Wait for SPA hydration (networkidle or 1.5s cap)
  await waitForRender(homePage);

  // Extract homepage data
  const homeData = await extractPageData(homePage, startUrl);

  if (!homeData) {
    await homePage.close().catch(() => {});
    return { pages: allPages, visitedUrls };
  }

  allPages.push(homeData);
  onPage(homeData);
  visitedNormalized.add(normalizeCrawlUrl(startUrl));
  visitedUrls.push(startUrl);

  // Click through sidebar/nav buttons to discover hash-routed pages.
  // Many SPAs use <button onClick> for navigation, so href-based
  // discovery misses them — we must click and observe hash changes.
  if (!shouldStop()) {
    const hashPages = await crawlHashRoutes(
      homePage,
      startUrl,
      visitedNormalized,
      deadline,
      MAX_PAGES,
      currentCount,
      shouldStop,
    );
    if (hashPages.length > 0) {
      sendLog(`Found ${hashPages.length} hash routes on homepage`);
      for (const p of hashPages) {
        allPages.push(p);
        onPage(p);
        visitedUrls.push(p.url);
      }
    }
  }

  await homePage.close().catch(() => {});

  if (shouldStop()) {
    sendLog(`Early exit — scanned ${allPages.length} page(s)`);
    return { pages: allPages, visitedUrls };
  }

  sendLog('Discovering subpages...');

  // --- Phase 2: Build prioritized URL queue ---
  const discoveredLinks = discoverLinks(homeData.html, startUrl);
  const probeUrls = buildProbeUrls(startUrl);
  const rawQueue = [...discoveredLinks, ...probeUrls];

  // Deduplicate and filter already-visited
  const enqueued = new Set<string>(visitedNormalized);
  const deduplicatedQueue: string[] = [];
  for (const url of rawQueue) {
    const norm = normalizeCrawlUrl(url);
    if (!enqueued.has(norm)) {
      enqueued.add(norm);
      deduplicatedQueue.push(url);
    }
  }

  // Sort so docs/about pages come first
  const prioritizedQueue = prioritizeUrls(deduplicatedQueue);

  if (prioritizedQueue.length === 0) {
    sendLog('No subpages discovered');
    return { pages: allPages, visitedUrls };
  }

  sendLog(`Found ${prioritizedQueue.length} subpages to check`);

  // --- Phase 3: Parallel crawl with multiple tabs ---
  let queueIndex = 0;

  const tabWorker = async (tabId: number): Promise<void> => {
    const page = await context.newPage();
    page.on('dialog', (dialog) => dialog.dismiss().catch(() => {}));

    try {
      while (true) {
        if (shouldStop()) break;
        if (Date.now() >= deadline) break;
        if (allPages.length >= MAX_PAGES) break;

        // Pop next URL from the shared queue
        if (queueIndex >= prioritizedQueue.length) break;
        const url = prioritizedQueue[queueIndex++];

        const norm = normalizeCrawlUrl(url);
        if (visitedNormalized.has(norm)) continue;
        visitedNormalized.add(norm);

        try {
          await page.goto(url, { waitUntil: 'load', timeout: PAGE_TIMEOUT_MS });
          await waitForRender(page);
        } catch {
          // Page failed to load — skip and continue
          continue;
        }

        const pageData = await extractPageData(page, url);
        if (!pageData) continue;

        allPages.push(pageData);
        onPage(pageData);
        visitedUrls.push(url);
        logger.debug(`[Tab ${tabId}] Scanned: ${url}`);

        // Check for early exit after each page
        if (shouldStop()) break;

        // Click through sidebar/nav buttons to discover hash-routed pages.
        // Crucial for SPAs with button-driven hash navigation (e.g. docs
        // sidebars with <button onClick={() => setHash(slug)}>).
        const hashPages = await crawlHashRoutes(
          page,
          url,
          visitedNormalized,
          deadline,
          MAX_PAGES,
          currentCount,
          shouldStop,
        );
        for (const p of hashPages) {
          allPages.push(p);
          onPage(p);
          visitedUrls.push(p.url);
        }

        if (shouldStop()) break;

        // Discover href-based links and add to queue
        const newLinks = discoverLinks(pageData.html, url);
        for (const link of newLinks) {
          const linkNorm = normalizeCrawlUrl(link);
          if (!enqueued.has(linkNorm)) {
            enqueued.add(linkNorm);
            prioritizedQueue.push(link);
          }
        }
      }
    } finally {
      await page.close().catch(() => {});
    }
  };

  const tabCount = Math.min(CONCURRENT_TABS, prioritizedQueue.length);
  const workers = Array.from({ length: tabCount }, (_, i) => tabWorker(i));
  await Promise.all(workers);

  sendLog(`Scanned ${allPages.length} page${allPages.length === 1 ? '' : 's'} total`);

  return { pages: allPages, visitedUrls };
};
