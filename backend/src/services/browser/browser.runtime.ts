/**
 * Playwright browser singleton — lazy-initialized Chromium shared across verifications.
 *
 * Supports two modes based on the `BROWSER_WS_ENDPOINT` env var:
 *   - **Remote (default):** Connects to a Playwright browser server running in a
 *     separate Docker container via `chromium.connect(wsEndpoint)`. The container
 *     is network-isolated — it can reach the public internet (to load websites)
 *     but not internal services (db, Valkey, etc.). Used in both local dev and prod.
 *   - **Local (debug only):** Launches Chromium in-process via `chromium.launch()`.
 *     Only used when `BROWSER_WS_ENDPOINT` is unset (e.g. `BROWSER_VISIBLE=true`
 *     headed debugging where you need to see the browser window).
 *
 * Each verification gets its own `BrowserContext` (like an incognito window) so
 * cookies, localStorage, and state are fully isolated between requests.
 *
 * @module
 */

import { Logger } from '@nestjs/common';
import { Browser, BrowserContext, BrowserContextOptions, chromium, Page } from 'playwright';

import { CONFIG } from '../../config';

const logger = new Logger('Browser');

/**
 * Debug mode — set `BROWSER_VISIBLE=true` in `.env` to open a visible Chromium
 * window and watch the agent navigate in real time. Adds a 500 ms slowMo delay
 * between every Playwright action so clicks/scrolls are easy to follow.
 * Only works without `BROWSER_WS_ENDPOINT` (local launch mode).
 */
const VISIBLE = CONFIG.browser.visible;

/** Remote browser server endpoint (e.g. `ws://browser:3001`). */
const WS_ENDPOINT = CONFIG.browser.wsEndpoint;

/** Shared context options applied to every new BrowserContext (viewport, UA, stealth). */
const buildContextOptions = (): BrowserContextOptions => ({
  viewport: { width: 1920, height: 1080 }, // Full HD desktop viewport (most common resolution)
  deviceScaleFactor: 1, // Force 1x — prevents Retina 2x screenshots (4× pixels)
  userAgent: USER_AGENT,
  ignoreHTTPSErrors: true, // Don't fail on self-signed SSL certificates
  permissions: ['clipboard-read', 'clipboard-write'], // Clipboard access for output extraction
});

/**
 * Lazy singleton browser instance. Starts as `null` and initializes on the first
 * `getPage()` / `getContext()` call. Reused for all subsequent requests because
 * launching/connecting Chromium is expensive; opening a new context is near-instant.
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
 * Initialize the browser singleton — connect to a remote server or launch locally.
 *
 * When `BROWSER_WS_ENDPOINT` is set, connects to the remote Playwright browser
 * server via WebSocket. All Playwright operations (contexts, pages, screenshots)
 * work identically over the WebSocket — the only difference is where Chromium runs.
 *
 * When unset, launches a local Chromium process (for headed debug sessions).
 */
const ensureBrowser = async (): Promise<void> => {
  if (browser) return;

  if (WS_ENDPOINT && !VISIBLE) {
    // Remote mode: connect to the isolated browser container via WebSocket.
    // The browser container is on a restricted Docker network that can reach
    // the public internet but not internal services (db, Valkey, Langfuse, etc.).
    logger.log(`Connecting to remote browser at ${WS_ENDPOINT}...`);
    browser = await chromium.connect(WS_ENDPOINT);
    logger.log('Remote browser connected');
  } else {
    // Local mode: launch Chromium in-process. Used for BROWSER_VISIBLE=true
    // headed debugging where you need to see the browser window on your screen.
    // BROWSER_VISIBLE=true overrides WS_ENDPOINT because a Docker container
    // can't render a visible window — headed mode requires a local process.
    logger.log(`Launching local Chromium (${VISIBLE ? 'visible' : 'headless'})...`);
    browser = await chromium.launch({
      headless: !VISIBLE, // false = visible window, true = invisible background
      slowMo: VISIBLE ? 500 : 0, // 500 ms delay between actions when visible
    });
    logger.log('Chromium ready');
  }
};

/**
 * Apply stealth patches to a BrowserContext so the browser appears non-automated.
 *
 * Patches `navigator.webdriver` to `false` — sites that check this property for
 * bot detection will see a normal browser. Uses `Object.defineProperty` (not
 * deletion) so `'webdriver' in navigator` still returns `true`, matching real
 * browser behavior where the property exists but returns `false`.
 */
const applyStealthPatches = async (context: BrowserContext): Promise<void> => {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', {
      get: () => false,
    });
  });
};

/**
 * Open a fresh incognito-like page, initializing the browser if needed.
 *
 * Returns a `Page` inside a new `BrowserContext` with stealth patches applied
 * and JS dialogs auto-dismissed. The caller must call {@link closePage} when
 * done to free the context.
 */
export const getPage = async (): Promise<{ page: Page; context: BrowserContext }> => {
  await ensureBrowser();

  // Create a new BrowserContext — like opening a new incognito/private browsing
  // window. Each context has its own cookies, localStorage, and session —
  // completely isolated so one site's data can't leak into another check.
  const context = await browser!.newContext(buildContextOptions());
  await applyStealthPatches(context);

  const page = await context.newPage();

  // Dismiss any JavaScript dialogs (alert/confirm/prompt) automatically.
  // Some websites show popups that would block our navigation.
  page.on('dialog', (dialog) => dialog.dismiss().catch(() => {}));

  return { page, context };
};

/**
 * Create a fresh `BrowserContext` without opening a page, initializing the browser if needed.
 *
 * Used by the parallel claim orchestrator — the caller opens pages per-claim via
 * `context.newPage()`. Claims in the same context share cookies/localStorage
 * (important for wallet-connect auth sharing). Same viewport, UA, and stealth
 * patches as {@link getPage}. The caller must call {@link closePage} when done.
 */
export const getContext = async (): Promise<BrowserContext> => {
  await ensureBrowser();

  const context = await browser!.newContext(buildContextOptions());
  await applyStealthPatches(context);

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
 * Shut down the shared Chromium process (or disconnect from the remote server).
 * Called on SIGTERM/SIGINT by {@link AppLifecycleService} to free system resources.
 */
export const closeBrowser = async (): Promise<void> => {
  if (browser) {
    logger.log('Shutting down Chromium...');
    await browser.close();
    browser = null; // Reset so ensureBrowser() would re-initialize if needed
    logger.log('Chromium closed');
  }
};
