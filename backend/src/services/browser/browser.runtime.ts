// ============================================
// browser.ts — Playwright browser management
// ============================================
// This module manages a single shared Chromium browser instance
// using the "lazy singleton" pattern. The browser launches on the
// first request (~2 seconds startup) and stays alive for reuse.
//
// Each verification request gets its own BrowserContext — think of
// it like opening a new incognito window. This isolates cookies,
// localStorage, and other state between requests so one site's
// data can't leak into another check.
//
// Exports:
//   getPage()      — Opens a fresh incognito-like page (launches browser if needed)
//   getContext()   — Creates a BrowserContext without a page (for parallel claim pages)
//   closePage()    — Closes a page and its context when done
//   closeBrowser() — Shuts down the entire browser (called on server exit)

// Import Playwright types. Browser is the main browser instance,
// BrowserContext is an isolated "incognito window", and Page is a
// single tab within a context.
import fs from 'fs';
import path from 'path';
import { Browser, BrowserContext, BrowserContextOptions, chromium, Page, Video } from 'playwright';

// ============================================
// Debug mode — watch the browser agent in real time
// ============================================
// Set BROWSER_VISIBLE=true in your .env file to open a visible Chromium
// window so you can watch the AI agent navigate, click, and scroll.
// When true:
//   - headless is OFF → you see the actual browser window
//   - slowMo adds a 500ms delay between every Playwright action so
//     clicks and scrolls happen slowly enough to follow with your eyes
//
// Default is headless (invisible) for production/normal use.
const VISIBLE = process.env.BROWSER_VISIBLE === 'true';
const RECORD_VIDEO = process.env.BROWSER_RECORD_VIDEO === 'true';
const RECORD_VIDEO_SIZE = { width: 1280, height: 720 };

// Video save directory — always backend/logs/videos regardless of cwd.
// __dirname points to the compiled .js location (backend/dist/services/browser/),
// so we walk up to the backend root and into logs/videos.
const VIDEO_DIR = process.env.BROWSER_VIDEO_DIR || path.resolve(__dirname, '..', '..', '..', 'logs', 'videos');

// ============================================
// Fake cursor script — injected into every page when RECORD_VIDEO is true
// ============================================
// Playwright doesn't render a mouse cursor in headless mode, so videos
// show actions happening with no visible pointer. This script creates a
// small colored circle that follows mousemove events and pulses on click,
// making the recorded videos much easier to follow.
//
// The element uses pointer-events:none so it never interferes with actual
// page interactions — clicks pass straight through it to the real target.
const CURSOR_INIT_SCRIPT = `
(() => {
  // Don't inject twice (page might reload)
  if (document.getElementById('__pw_cursor')) return;

  // Create the cursor dot — a small red circle with a subtle glow
  const dot = document.createElement('div');
  dot.id = '__pw_cursor';
  dot.style.cssText = [
    'position: fixed',
    'top: 0',
    'left: 0',
    'width: 16px',
    'height: 16px',
    'border-radius: 50%',
    'background: rgba(255, 60, 60, 0.75)',
    'box-shadow: 0 0 8px rgba(255, 60, 60, 0.5)',
    'pointer-events: none',           // never intercept clicks
    'z-index: 2147483647',            // always on top
    'transform: translate(-50%, -50%)', // center on cursor position
    'transition: transform 0.08s ease-out, background 0.1s',
    'will-change: left, top',
  ].join(';');

  document.documentElement.appendChild(dot);

  // Track mouse position — update cursor dot on every move
  document.addEventListener('mousemove', (e) => {
    dot.style.left = e.clientX + 'px';
    dot.style.top  = e.clientY + 'px';
  }, true);

  // Click animation — briefly scale up and brighten, then revert
  document.addEventListener('mousedown', () => {
    dot.style.transform = 'translate(-50%, -50%) scale(2)';
    dot.style.background = 'rgba(255, 60, 60, 1)';
  }, true);
  document.addEventListener('mouseup', () => {
    dot.style.transform = 'translate(-50%, -50%) scale(1)';
    dot.style.background = 'rgba(255, 60, 60, 0.75)';
  }, true);
})();
`;

function buildContextOptions(): BrowserContextOptions {
  const options: BrowserContextOptions = {
    viewport: { width: 1920, height: 1080 }, // Full HD desktop viewport (most common resolution)
    deviceScaleFactor: 1, // Force 1x — prevents Retina 2x screenshots (4× pixels)
    userAgent: USER_AGENT, // Use our realistic user-agent string
    ignoreHTTPSErrors: true, // Don't fail on self-signed SSL certificates
    permissions: ['clipboard-read', 'clipboard-write'], // Allow clipboard access for v2 output extraction
  };

  if (RECORD_VIDEO) {
    fs.mkdirSync(VIDEO_DIR, { recursive: true });
    options.recordVideo = {
      dir: VIDEO_DIR,
      size: RECORD_VIDEO_SIZE,
    };
  }

  return options;
}

// ============================================
// Lazy singleton browser instance
// ============================================
// We store the browser in a module-level variable. It starts as null
// and gets set the first time getPage() is called. After that, every
// subsequent call reuses this same browser instance.
//
// Why a singleton? Launching a browser is expensive (~2s). By keeping
// one alive, subsequent checks start instantly (just open a new tab).
let browser: Browser | null = null;

// A realistic user-agent string so websites don't detect us as a bot.
// Some sites block requests from headless browsers — a normal-looking
// user-agent helps avoid that. This is Chrome 131 on macOS.
const USER_AGENT = `\
Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36`;

// ============================================
// getPage() — Get a fresh browser page
// ============================================
// Returns a new Page inside a new BrowserContext (incognito).
// Launches the browser if it's not running yet.
//
// The caller is responsible for calling closePage() when done
// to clean up the context and free memory.
export async function getPage(): Promise<{ page: Page; context: BrowserContext }> {
  // Launch the browser if this is the first call (lazy init).
  // chromium.launch() downloads and starts a Chromium process.
  //
  // When BROWSER_VISIBLE is true, we run in headed mode so you can
  // watch the agent work. slowMo adds a delay (in ms) between every
  // Playwright action — clicks, scrolls, typing — so they're slow
  // enough to follow visually. Without slowMo the actions happen
  // in milliseconds and you'd barely see anything.
  if (!browser) {
    console.log(
      `[Browser] Launching Chromium (${VISIBLE ? 'visible' : 'headless'})` +
        `${RECORD_VIDEO ? ` with video recording -> ${VIDEO_DIR}` : ''}...`,
    );
    browser = await chromium.launch({
      headless: !VISIBLE, // false = visible window, true = invisible background
      slowMo: VISIBLE ? 500 : 0, // 500ms delay between actions when visible
    });
    console.log('[Browser] Chromium ready');
  }

  // Create a new BrowserContext — this is like opening a new
  // incognito/private browsing window. Each context has its own
  // cookies, localStorage, and session — completely isolated.
  const context = await browser.newContext(buildContextOptions());

  // ---- Stealth patches ----
  // Patch navigator.webdriver to false. This runs before any page scripts
  // on every page load in this context, making the browser appear
  // non-automated to sites that check this property for bot detection.
  // Uses Object.defineProperty (not deletion) so 'webdriver' in navigator
  // still returns true — matching real browser behavior where the property
  // exists but returns false.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', {
      get: () => false,
    });
  });

  // Inject fake cursor when recording video — makes the pointer visible in playback
  if (RECORD_VIDEO) {
    await context.addInitScript(CURSOR_INIT_SCRIPT);
  }

  if (VISIBLE) {
    console.log('[Browser] Stealth patches applied (webdriver=false, viewport=1920x1080)');
  }

  // Open a new page (tab) inside this context
  const page = await context.newPage();

  // Dismiss any JavaScript dialogs (alert/confirm/prompt) automatically.
  // Some websites show popups that would block our navigation.
  // page.on() registers an event handler — every time a dialog appears,
  // we immediately dismiss it.
  page.on('dialog', (dialog) => dialog.dismiss().catch(() => {}));

  return { page, context };
}

// ============================================
// getContext() — Get a fresh BrowserContext without creating a page
// ============================================
// Used by the parallel claim orchestrator. Returns a BrowserContext
// with the same configuration as getPage() (viewport, user-agent, etc.)
// but does NOT create a page. The caller creates pages per-claim via
// context.newPage(). This allows multiple claims to run on separate
// tabs within the same context (shared cookies, localStorage, etc.
// which is important for future wallet-connect auth sharing).
//
// The caller is responsible for calling closePage(context) when done.
export async function getContext(): Promise<BrowserContext> {
  // Launch the browser if this is the first call (same lazy init as getPage).
  if (!browser) {
    console.log(
      `[Browser] Launching Chromium (${VISIBLE ? 'visible' : 'headless'})` +
        `${RECORD_VIDEO ? ` with video recording -> ${VIDEO_DIR}` : ''}...`,
    );
    browser = await chromium.launch({
      headless: !VISIBLE,
      slowMo: VISIBLE ? 500 : 0,
    });
    console.log('[Browser] Chromium ready');
  }

  // Create a new BrowserContext with the same config as getPage().
  // No page is created — the orchestrator opens pages per-claim.
  const context = await browser.newContext(buildContextOptions());

  // ---- Stealth patches ----
  // Patch navigator.webdriver to false. This runs before any page scripts
  // on every page load in this context, making the browser appear
  // non-automated to sites that check this property for bot detection.
  // Uses Object.defineProperty (not deletion) so 'webdriver' in navigator
  // still returns true — matching real browser behavior where the property
  // exists but returns false.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', {
      get: () => false,
    });
  });

  // Inject fake cursor when recording video — makes the pointer visible in playback
  if (RECORD_VIDEO) {
    await context.addInitScript(CURSOR_INIT_SCRIPT);
  }

  if (VISIBLE) {
    console.log('[Browser] Stealth patches applied (webdriver=false, viewport=1920x1080)');
  }

  return context;
}

// ============================================
// closePage() — Clean up a page and its context
// ============================================
// Called after each verification is complete. Closes the context
// (which also closes all pages inside it) to free memory.
// Uses try/catch because the browser might have already been closed.
export async function closePage(context: BrowserContext): Promise<void> {
  const videos: Video[] = RECORD_VIDEO
    ? context
        .pages()
        .map((page) => page.video())
        .filter((video): video is Video => !!video)
    : [];

  try {
    await context.close();
    if (RECORD_VIDEO) {
      for (const video of videos) {
        try {
          const savedPath = await video.path();
          console.log(`[Browser] Video saved: ${savedPath}`);
        } catch {
          // Best effort — if path isn't available we still keep normal cleanup flow.
        }
      }
    }
  } catch {
    // Ignore errors — the browser might already be closed (e.g. during shutdown)
  }
}

// ============================================
// closeBrowser() — Shut down the entire browser
// ============================================
// Called when the server is shutting down (SIGINT/SIGTERM).
// Kills the Chromium process completely to free system resources.
export async function closeBrowser(): Promise<void> {
  if (browser) {
    console.log('[Browser] Shutting down Chromium...');
    await browser.close();
    browser = null; // Reset so getPage() would re-launch if needed
    console.log('[Browser] Chromium closed');
  }
}
