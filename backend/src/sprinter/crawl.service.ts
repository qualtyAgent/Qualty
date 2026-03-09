/**
 * Website scanner for the Sprinter.
 *
 * Crawls an entire website: homepage first, then docs/about pages, then
 * everything else. Handles hash-routed SPAs by detecting navigation
 * elements in the DOM and iterating through hashes on the same tab.
 *
 * Runs CA and Twitter checks incrementally as pages are discovered,
 * stopping early once all checks are resolved. Owns the full browser
 * context lifecycle — callers pass a Token and get back scan results.
 */

import { Injectable, Logger } from '@nestjs/common';
import { BrowserContext, Page } from 'playwright';

import { closePage, getContext } from '../services/browser/browser.runtime';
import { SprintCheckResult } from '../types/sprinter';
import { Token } from '../types/token';
import { SseContext } from '../utils/sse-context';
import { runCaCheck } from './checks/ca-check';
import { runTwitterCheck } from './checks/twitter-check';
import { PageData } from './sprinter.types';
import { buildProbeUrls, discoverLinks, prioritizeUrls } from './utils/crawl-helpers';
import { normalizeCrawlUrl } from './utils/normalize';

// ====================================================================
// Constants
// ====================================================================

/** Maximum number of pages (including hash-route extractions) across all tabs. */
const MAX_PAGES = 50;

/** Maximum number of parallel tabs for subpage crawling. */
const CONCURRENT_TABS = 5;

/** Timeout for each individual page navigation (ms). */
const PAGE_TIMEOUT_MS = 8_000;

/** Total time budget for the entire sprint (ms). */
export const SPRINT_TIMEOUT_MS = 60_000;

/** Maximum nav/sidebar buttons to click when discovering hash routes. */
const MAX_HASH_CLICKS = 30;

/**
 * Selector that targets clickable sidebar/nav items. Covers multiple UI
 * library patterns — shadcn, Radix, MUI, Chakra, generic sidebars, and
 * standard hash links. Broader is better here: if a click doesn't change
 * the hash, we just skip it (no harm done).
 */
const NAV_BUTTON_SELECTOR = [
  '[data-sidebar="menu-button"]',
  'nav button',
  'nav a[href^="#"]',
  '[role="navigation"] button',
  '[role="navigation"] a[href^="#"]',
  '[class*="sidebar" i] button',
  '[class*="sidebar" i] a[href^="#"]',
  '[class*="side-menu" i] button',
  '[class*="menu-list" i] button',
  '[role="tab"]',
  '[role="menuitem"]',
  'a[href^="#"]',
].join(', ');

/**
 * Waits for a page to finish rendering. Uses `networkidle` with a
 * safety cap — many sites never reach true idle (analytics, websockets),
 * so we race against a fixed timeout.
 */
const waitForRender = async (page: Page, timeoutMs = 1_500): Promise<void> => {
  await Promise.race([page.waitForLoadState('networkidle').catch(() => {}), page.waitForTimeout(timeoutMs)]);
};

// ====================================================================
// Scan state + result types
// ====================================================================

/**
 * Per-scan mutable state shared across all crawl phases.
 * Created fresh for each `scan()` call so concurrent scans don't conflict.
 */
interface ScanState {
  readonly token: Token;
  readonly website: string;
  readonly deadline: number;
  readonly pages: PageData[];
  readonly visitedNormalized: Set<string>;
  readonly visitedUrls: string[];
  shouldStop: boolean;
}

/** Result from scanning a token's website. */
export interface ScanResult {
  /** All pages successfully extracted during the crawl. */
  pages: PageData[];
  /** URLs visited (for inclusion in the final SprintResult). */
  visitedUrls: string[];
  /** CA and Twitter check results (includes unreachable-site fallbacks). */
  checks: SprintCheckResult[];
}

// ====================================================================
// Scan service
// ====================================================================

/**
 * Website scanner that manages the full browser lifecycle.
 *
 * Launches a browser context, crawls the homepage and subpages in parallel,
 * discovers hash-routed SPA sections, runs CA and Twitter checks
 * incrementally, and stops early once all checks are resolved.
 */
@Injectable()
export class CrawlService {
  private readonly logger = new Logger(CrawlService.name);

  /**
   * Scans a token's website for CA presence and Twitter/X link consistency.
   * Crawls the homepage and subpages in parallel, running checks after each
   * page extraction. Stops early when both checks are resolved.
   *
   * Manages the browser context lifecycle internally — the context is
   * always cleaned up, even on errors.
   *
   * @param token - Token with `website`, `address`, and optional `twitter`.
   * @returns Pages, visited URLs, and check results.
   */
  async scan(token: Token): Promise<ScanResult> {
    const sse = SseContext.getInstance();
    const state: ScanState = {
      token,
      website: token.website!,
      deadline: Date.now() + SPRINT_TIMEOUT_MS,
      pages: [],
      visitedNormalized: new Set<string>(),
      visitedUrls: [],
      shouldStop: false,
    };

    let context: BrowserContext;

    try {
      context = await getContext();
    } catch (err) {
      this.logger.error(`Failed to launch browser context: ${err instanceof Error ? err.message : String(err)}`);
      return this.buildResult(state);
    }

    try {
      // Block fonts and media at the context level — saves 100-300ms per page
      // by preventing large font files and media from loading. Images and CSS
      // are kept since they're lightweight and needed for proper rendering.
      await context.route('**/*', (route) => {
        const type = route.request().resourceType();
        if (['font', 'media'].includes(type)) return route.abort();

        return route.continue();
      });

      // --- Phase 1: Load homepage ---
      sse.sendLog('Loading homepage...');
      const homePage = await context.newPage();
      homePage.on('dialog', (dialog) => dialog.dismiss().catch(() => {}));

      try {
        await homePage.goto(state.website, { waitUntil: 'load', timeout: 10_000 });
      } catch (err) {
        this.logger.warn(`Homepage load failed: ${err instanceof Error ? err.message : String(err)}`);
        await homePage.close().catch(() => {});
        return this.buildResult(state);
      }

      // Cloudflare challenge detection
      const title = await homePage.title().catch(() => '');
      if (title.toLowerCase().includes('just a moment')) {
        sse.sendLog('Website access blocked — could not scan');
        await homePage.close().catch(() => {});
        return this.buildResult(state);
      }

      // Wait for SPA hydration (networkidle or 1.5s cap)
      await waitForRender(homePage);

      const homeData = await this.extractPageData(homePage, state.website);
      if (!homeData) {
        await homePage.close().catch(() => {});
        return this.buildResult(state);
      }

      state.visitedNormalized.add(normalizeCrawlUrl(state.website));
      this.recordPage(state, homeData);

      // Click through sidebar/nav buttons to discover hash-routed pages.
      // Many SPAs use <button onClick> for navigation, so href-based
      // discovery misses them — we must click and observe hash changes.
      if (!state.shouldStop) {
        const hashPages = await this.crawlHashRoutes(state, homePage, state.website);
        if (hashPages.length > 0) {
          sse.sendLog(`Found ${hashPages.length} sections on homepage`);
          for (const p of hashPages) {
            this.recordPage(state, p);
          }
        }
      }

      await homePage.close().catch(() => {});

      if (state.shouldStop) {
        sse.sendLog(
          `Stopping scan early after scanning ${state.pages.length} ` + `page${state.pages.length === 1 ? '' : 's'}`,
        );
        return this.buildResult(state);
      }

      sse.sendLog('Scanning website...');

      // --- Phase 2: Build prioritized URL queue ---
      const discoveredLinks = discoverLinks(homeData.html, state.website);
      const probeUrls = buildProbeUrls(state.website);
      const rawQueue = [...discoveredLinks, ...probeUrls];

      // Deduplicate and filter already-visited
      const enqueued = new Set<string>(state.visitedNormalized);
      const deduplicatedQueue: string[] = [];
      for (const url of rawQueue) {
        const norm = normalizeCrawlUrl(url);
        if (!enqueued.has(norm)) {
          enqueued.add(norm);
          deduplicatedQueue.push(url);
        }
      }

      const prioritizedQueue = prioritizeUrls(deduplicatedQueue);

      if (prioritizedQueue.length === 0) {
        sse.sendLog('No additional pages found');
        return this.buildResult(state);
      }

      sse.sendLog(`Found ${prioritizedQueue.length} pages to scan`);

      // --- Phase 3: Parallel crawl with multiple tabs ---
      let queueIndex = 0;

      const tabWorker = async (tabId: number): Promise<void> => {
        const page = await context.newPage();
        page.on('dialog', (dialog) => dialog.dismiss().catch(() => {}));

        try {
          while (true) {
            if (
              state.shouldStop ||
              Date.now() >= state.deadline ||
              state.pages.length >= MAX_PAGES ||
              queueIndex >= prioritizedQueue.length
            )
              break;

            const url = prioritizedQueue[queueIndex++];
            const norm = normalizeCrawlUrl(url);
            if (state.visitedNormalized.has(norm)) continue;
            state.visitedNormalized.add(norm);

            try {
              await page.goto(url, { waitUntil: 'load', timeout: PAGE_TIMEOUT_MS });
              await waitForRender(page);
            } catch {
              continue;
            }

            const pageData = await this.extractPageData(page, url);
            if (!pageData) continue;

            this.recordPage(state, pageData);
            this.logger.debug(`[Tab ${tabId}] Scanned: ${url}`);

            if (state.shouldStop) break;

            // Discover hash-routed SPA sections on this subpage
            const hashPages = await this.crawlHashRoutes(state, page, url);
            for (const p of hashPages) {
              this.recordPage(state, p);
            }

            if (state.shouldStop) break;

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

      sse.sendLog(`Scanned ${state.pages.length} page${state.pages.length === 1 ? '' : 's'} total`);
    } catch (err) {
      this.logger.error(`Crawl failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      await closePage(context!);
    }

    return this.buildResult(state);
  }

  // ====================================================================
  // Private methods (operate on ScanState + this.logger)
  // ====================================================================

  /**
   * Extracts page data (innerText + full HTML) from a Playwright Page.
   * Runs a single `page.evaluate()` to minimize IPC round-trips.
   */
  private async extractPageData(page: Page, url: string): Promise<PageData | null> {
    try {
      const { innerText, html } = (await page.evaluate(`({
        innerText: document.body?.innerText ?? '',
        html: document.documentElement?.outerHTML ?? '',
      })`)) as { innerText: string; html: string };

      return { innerText, html, url };
    } catch (err) {
      this.logger.warn(`Failed to extract from ${url}: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }

  /**
   * Records an extracted page and runs incremental CA + Twitter checks.
   * When both checks are resolved, flips `state.shouldStop` so the
   * crawler stops visiting new pages.
   */
  private recordPage(state: ScanState, pageData: PageData): void {
    state.pages.push(pageData);
    state.visitedUrls.push(pageData.url);

    if (state.shouldStop) return;

    const ca = runCaCheck(state.pages, state.token.address);
    const caResolved = ca.status === 'match' || ca.status === 'mismatch';
    if (!caResolved) return;

    const tw = runTwitterCheck(state.pages, state.token.twitter);
    if (tw.status !== 'not_found' || !state.token.twitter) {
      state.shouldStop = true;
      SseContext.getInstance().sendLog('All checks complete');
    }
  }

  /**
   * Discovers hash-based routes by clicking sidebar/nav buttons and
   * observing hash changes. Many SPAs use `<button onClick>` for
   * navigation instead of `<a href="#...">`, so the only reliable way
   * to discover them is to click each button and read the hash.
   *
   * Runs on the same tab — no HTTP round-trips, just client-side re-renders.
   *
   * @returns Array of PageData entries, one per discovered hash route.
   */
  private async crawlHashRoutes(state: ScanState, page: Page, baseUrl: string): Promise<PageData[]> {
    const results: PageData[] = [];

    const rawCount = await page
      .locator(NAV_BUTTON_SELECTOR)
      .count()
      .catch(() => 0);
    const buttonCount = Math.min(rawCount, MAX_HASH_CLICKS);
    if (buttonCount === 0) return results;

    // Record the initial origin + pathname so we can detect whether a
    // click navigated away (bad) or just changed the hash (good).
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
      if (state.shouldStop || Date.now() >= state.deadline || state.pages.length + results.length >= MAX_PAGES) break;

      try {
        const btn = page.locator(NAV_BUTTON_SELECTOR).nth(i);

        // Skip if not visible (collapsed sections, mobile-only menus)
        if (!(await btn.isVisible().catch(() => false))) continue;

        await btn.click({ timeout: 2_000 });
        // Wait for the SPA to re-render — hash changes are client-side,
        // 250ms is plenty for a state update + re-render.
        await page.waitForTimeout(250);

        // If the click navigated to a different page entirely, stop —
        // the remaining button references are stale anyway.
        const currentUrl = page.url();
        if (!currentUrl.startsWith(baseOriginPath)) break;

        const newHash = (await page.evaluate('window.location.hash')) as string;
        if (!newHash || newHash === '#' || newHash === initialHash) continue;

        const hashUrl = `${baseOriginPath}${newHash}`;
        const norm = normalizeCrawlUrl(hashUrl);
        if (state.visitedNormalized.has(norm)) continue;
        state.visitedNormalized.add(norm);

        const data = await this.extractPageData(page, hashUrl);
        if (data) results.push(data);
      } catch {
        // Click or extraction failed — skip this button
      }
    }

    return results;
  }

  /**
   * Builds the final check results from the accumulated pages.
   * If no pages were extracted, returns "unreachable" placeholders.
   */
  private buildChecks(state: ScanState): SprintCheckResult[] {
    if (state.pages.length === 0) {
      return [
        {
          type: 'ca',
          status: 'not_found',
          summary: 'Site unreachable — could not check for contract address',
          expected: state.token.address,
        },
        {
          type: 'social_twitter',
          status: 'not_found',
          summary: 'Site unreachable — could not check Twitter/X links',
        },
      ];
    }
    return [runCaCheck(state.pages, state.token.address), runTwitterCheck(state.pages, state.token.twitter)];
  }

  /** Packages state into the final ScanResult. */
  private buildResult(state: ScanState): ScanResult {
    return {
      pages: state.pages,
      visitedUrls: state.visitedUrls,
      checks: this.buildChecks(state),
    };
  }
}
