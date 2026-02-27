/**
 * Playwright browser singleton — lazy-launched Chromium shared across verifications.
 *
 * Manages a single Chromium process using the "lazy singleton" pattern: the browser
 * launches on the first request (~2 s startup) and stays alive for reuse. Each
 * verification gets its own `BrowserContext` (like an incognito window) so cookies,
 * localStorage, and state are fully isolated between requests.
 *
 * @module
 */

import { Browser, BrowserContext, BrowserContextOptions, chromium, Page } from 'playwright';

import { CONFIG } from '../../config';

/**
 * Debug mode — set `BROWSER_VISIBLE=true` in `.env` to open a visible Chromium
 * window and watch the agent navigate in real time. Adds a 500 ms slowMo delay
 * between every Playwright action so clicks/scrolls are easy to follow.
 */
const VISIBLE = CONFIG.browser.visible;

/** Shared context options applied to every new BrowserContext (viewport, UA, stealth). */
const buildContextOptions = (): BrowserContextOptions => ({
  viewport: { width: 1920, height: 1080 }, // Full HD desktop viewport (most common resolution)
  deviceScaleFactor: 1, // Force 1x — prevents Retina 2x screenshots (4× pixels)
  userAgent: USER_AGENT,
  ignoreHTTPSErrors: true, // Don't fail on self-signed SSL certificates
  permissions: ['clipboard-read', 'clipboard-write'], // Clipboard access for output extraction
});

/**
 * Lazy singleton browser instance. Starts as `null` and launches on the first
 * `getPage()` / `getContext()` call. Reused for all subsequent requests because
 * launching Chromium is expensive (~2 s); opening a new tab is near-instant.
 */
let browser: Browser | null = null;

/**
 * Realistic Chrome-on-macOS user-agent string. Sites that block headless
 * browsers check this header — a normal-looking UA avoids detection.
 * macOS + Chrome is the most common combo on the web, so it blends in
 * well regardless of the actual host OS.
 */
const USER_AGENT = `\
Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36`;

/**
 * Open a fresh incognito-like page, launching Chromium if needed.
 *
 * Returns a `Page` inside a new `BrowserContext` with stealth patches applied
 * (`navigator.webdriver = false`) and JS dialogs auto-dismissed. The caller
 * must call {@link closePage} when done to free the context.
 */
export const getPage = async (): Promise<{ page: Page; context: BrowserContext }> => {
  // Lazy-launch Chromium on first call. chromium.launch() starts a Chromium process.
  // When BROWSER_VISIBLE is true, we run in headed mode so you can watch the agent
  // work. slowMo adds a delay (in ms) between every Playwright action — clicks,
  // scrolls, typing — so they're slow enough to follow visually.
  if (!browser) {
    console.log(`[Browser] Launching Chromium (${VISIBLE ? 'visible' : 'headless'})...`);
    browser = await chromium.launch({
      headless: !VISIBLE, // false = visible window, true = invisible background
      slowMo: VISIBLE ? 500 : 0, // 500 ms delay between actions when visible
    });
    console.log('[Browser] Chromium ready');
  }

  // Create a new BrowserContext — like opening a new incognito/private browsing
  // window. Each context has its own cookies, localStorage, and session —
  // completely isolated so one site's data can't leak into another check.
  const context = await browser.newContext(buildContextOptions());

  // Stealth: patch navigator.webdriver to false. This runs before any page
  // scripts on every page load in this context, making the browser appear
  // non-automated to sites that check this property for bot detection.
  // Uses Object.defineProperty (not deletion) so `'webdriver' in navigator`
  // still returns true — matching real browser behavior where the property
  // exists but returns false.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', {
      get: () => false,
    });
  });

  if (VISIBLE) {
    console.log('[Browser] Stealth patches applied (webdriver=false, viewport=1920x1080)');
  }

  const page = await context.newPage();

  // Dismiss any JavaScript dialogs (alert/confirm/prompt) automatically.
  // Some websites show popups that would block our navigation.
  // page.on() registers an event handler — every time a dialog appears,
  // we immediately dismiss it.
  page.on('dialog', (dialog) => dialog.dismiss().catch(() => {}));

  return { page, context };
};

/**
 * Create a fresh `BrowserContext` without opening a page, launching Chromium if needed.
 *
 * Used by the parallel claim orchestrator — the caller opens pages per-claim via
 * `context.newPage()`. Claims in the same context share cookies/localStorage
 * (important for wallet-connect auth sharing). Same viewport, UA, and stealth
 * patches as {@link getPage}. The caller must call {@link closePage} when done.
 */
export const getContext = async (): Promise<BrowserContext> => {
  if (!browser) {
    console.log(`[Browser] Launching Chromium (${VISIBLE ? 'visible' : 'headless'})...`);
    browser = await chromium.launch({
      headless: !VISIBLE,
      slowMo: VISIBLE ? 500 : 0,
    });
    console.log('[Browser] Chromium ready');
  }

  const context = await browser.newContext(buildContextOptions());

  // Stealth: patch navigator.webdriver to false. This runs before any page
  // scripts on every page load in this context, making the browser appear
  // non-automated to sites that check this property for bot detection.
  // Uses Object.defineProperty (not deletion) so `'webdriver' in navigator`
  // still returns true — matching real browser behavior where the property
  // exists but returns false.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', {
      get: () => false,
    });
  });

  if (VISIBLE) {
    console.log('[Browser] Stealth patches applied (webdriver=false, viewport=1920x1080)');
  }

  return context;
};

/**
 * Close a `BrowserContext` (and all pages inside it) to free memory.
 * Safe to call even if the browser was already shut down.
 */
export const closePage = async (context: BrowserContext): Promise<void> => {
  try {
    await context.close();
  } catch {
    // Browser might already be closed (e.g. during shutdown).
  }
};

/**
 * Shut down the shared Chromium process entirely. Called on SIGTERM/SIGINT
 * by {@link BrowserLifecycleService} to free system resources.
 */
export const closeBrowser = async (): Promise<void> => {
  if (browser) {
    console.log('[Browser] Shutting down Chromium...');
    await browser.close();
    browser = null; // Reset so getPage() would re-launch if needed
    console.log('[Browser] Chromium closed');
  }
};
