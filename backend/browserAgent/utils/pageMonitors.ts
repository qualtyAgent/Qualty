// ============================================
// utils/pageMonitors.ts — Ambient Console + Network monitors
// ============================================
// Two passive monitors that attach to a Playwright Page at creation time
// and collect signals throughout the investigation. No LLM calls, no latency —
// they just listen and store events for later analysis.
//
// ConsoleMonitor: captures JS console errors/warnings + uncaught exceptions.
// NetworkMonitor: tracks XHR/Fetch API calls with status codes + WebSocket connections.
//
// Both expose a mark()/getNewSince() API for before/after comparison:
//   const mark = monitor.mark();
//   // ... do some action ...
//   const newEvents = monitor.getNewSince(mark);
//
// Classification functions (isCrashError, isHandledError, classifyNetworkResult)
// help the executeTool integration emit the right evidence type:
// - Crash errors (TypeError, uncaught) → negative evidence
// - Handled errors ("not found", "invalid") → POSITIVE evidence (backend works!)
// - 4xx responses → POSITIVE (backend validated input, feature is functional)
// - 5xx responses → NEGATIVE (server broken)
// - 0 API calls after action → SUSPICIOUS (possible larp / dead button)

import { Page } from 'playwright';

// ============================================
// Types — used by both monitors and external consumers
// ============================================

// A single console log entry captured by ConsoleMonitor.
// Includes the Playwright message type (error, warning, log, etc.)
// and the raw text content of the message.
export interface ConsoleEntry {
  type: 'error' | 'warning' | 'pageerror'; // "pageerror" = uncaught JS exception
  text: string; // The console message text or error stack
  timestamp: number; // Date.now() when captured
}

// A single network request+response pair captured by NetworkMonitor.
// Only API calls (XHR/Fetch) are tracked — static assets are ignored.
export interface NetworkEntry {
  method: string; // HTTP method: GET, POST, PUT, DELETE, etc.
  url: string; // Full request URL (truncated to 200 chars for logging)
  status: number; // HTTP response status code (0 if no response received)
  resourceType: string; // Playwright resource type: "xhr", "fetch", etc.
  timestamp: number; // Date.now() when response was received
}

// Bundle both monitors into a single object for easy parameter passing.
// Passed from orchestrator → investigator → executeTool.
export interface PageMonitors {
  console: ConsoleMonitor;
  network: NetworkMonitor;
}

// ============================================
// ConsoleMonitor — captures JS errors + uncaught exceptions
// ============================================
// Attaches to page.on('console') and page.on('pageerror') on creation.
// Filters out noise (Chrome extension errors, known-harmless warnings).
// Stores entries with timestamps for correlation with user actions.
export class ConsoleMonitor {
  // All captured entries, in chronological order
  private entries: ConsoleEntry[] = [];

  // --- Noise filters ---
  // Chrome extension errors and known-harmless messages that would create
  // false negatives if we reported them as "app is broken".
  // These patterns match common noise from browser extensions, analytics,
  // font loading, favicon requests, and framework dev-mode warnings.
  private static NOISE_PATTERNS: RegExp[] = [
    /chrome-extension:\/\//i, // Browser extension errors
    /moz-extension:\/\//i, // Firefox extension errors
    /favicon\.ico/i, // Missing favicon (almost every site)
    /Failed to load resource.*favicon/i, // Variant favicon error
    /downloadable font.*was not used/i, // Font subsetting warnings
    /third-party cookie/i, // Chrome cookie deprecation warnings
    /DevTools/i, // DevTools-related messages
    /\[HMR\]/i, // Hot Module Replacement (dev mode only)
    /\[vite\]/i, // Vite dev server messages
    /webpack/i, // Webpack dev messages
    /Download the React DevTools/i, // React dev mode suggestion
    /Manifest: Line/i, // Extension manifest warnings
    /Permissions policy/i, // Permissions policy warnings
    /CORS/i, // Cross-origin warnings (very common, usually not app bugs)
  ];

  // Attach this monitor to a Playwright page.
  // Call once after page creation — listeners persist for the page lifetime.
  attach(page: Page): void {
    // Capture console.error() and console.warn() messages.
    // We skip console.log/info/debug — they're too noisy and rarely indicate bugs.
    page.on('console', (msg) => {
      const type = msg.type();
      // Only capture errors and warnings — skip log, info, debug, trace
      if (type !== 'error' && type !== 'warning') return;

      const text = msg.text();
      // Filter out browser noise that isn't from the app itself
      if (ConsoleMonitor.NOISE_PATTERNS.some((p) => p.test(text))) return;

      this.entries.push({
        type: type as 'error' | 'warning',
        text: text.slice(0, 500), // Truncate long messages
        timestamp: Date.now(),
      });
    });

    // Capture uncaught JS exceptions (TypeError, ReferenceError, etc.).
    // These are more serious than console.error — they mean code crashed.
    page.on('pageerror', (error) => {
      const text = error.message || error.toString();
      // Filter out noise
      if (ConsoleMonitor.NOISE_PATTERNS.some((p) => p.test(text))) return;

      this.entries.push({
        type: 'pageerror',
        text: text.slice(0, 500),
        timestamp: Date.now(),
      });
    });
  }

  // Get ALL captured entries (for final summary before Judge).
  getErrors(): ConsoleEntry[] {
    return this.entries;
  }

  // Get the current position in the entries array.
  // Call before an action, then use getNewSince() after to see what appeared.
  mark(): number {
    return this.entries.length;
  }

  // Get entries added since a previous mark() position.
  // Used for before/after comparison around action button clicks.
  getNewSince(markPosition: number): ConsoleEntry[] {
    return this.entries.slice(markPosition);
  }
}

// ============================================
// NetworkMonitor — tracks XHR/Fetch API calls + WebSocket connections
// ============================================
// Attaches to page.on('response') and page.on('websocket') on creation.
// Only tracks API calls (XHR, Fetch) — ignores static assets (images, CSS, JS, fonts).
// Stores entries with method, URL, status code, and timestamp.
export class NetworkMonitor {
  // All captured API call entries, in chronological order
  private entries: NetworkEntry[] = [];

  // Whether any WebSocket connection was opened during the session
  private wsDetected = false;

  // Resource types we care about — only API calls, not static assets.
  // Playwright resource types: "document", "stylesheet", "image", "media",
  // "font", "script", "texttrack", "xhr", "fetch", "eventsource", "websocket",
  // "manifest", "other".
  private static API_TYPES = new Set(['xhr', 'fetch']);

  // Attach this monitor to a Playwright page.
  // Call once after page creation — listeners persist for the page lifetime.
  attach(page: Page): void {
    // Track API responses (XHR/Fetch) — we listen to 'response' instead of 'request'
    // because we need the HTTP status code. The response event fires after the
    // server responds, giving us both the request info and the status.
    page.on('response', (response) => {
      const request = response.request();
      const resourceType = request.resourceType();

      // Only track XHR and Fetch — skip static assets
      if (!NetworkMonitor.API_TYPES.has(resourceType)) return;

      this.entries.push({
        method: request.method(),
        url: request.url().slice(0, 200), // Truncate long URLs
        status: response.status(),
        resourceType,
        timestamp: Date.now(),
      });
    });

    // Track WebSocket connections — strong signal of live/real-time functionality.
    // A static larp page won't have WebSocket connections.
    page.on('websocket', () => {
      this.wsDetected = true;
    });
  }

  // Get ALL captured API call entries (for final summary).
  getApiCalls(): NetworkEntry[] {
    return this.entries;
  }

  // Get the current position in the entries array.
  // Call before an action, then use getNewApiCallsSince() after.
  mark(): number {
    return this.entries.length;
  }

  // Get API calls recorded since a previous mark() position.
  // Used for before/after comparison around action button clicks.
  getNewApiCallsSince(markPosition: number): NetworkEntry[] {
    return this.entries.slice(markPosition);
  }

  // Whether any WebSocket connection was opened during the investigation.
  // WebSocket = live data streaming — very strong positive signal.
  hasWebSocket(): boolean {
    return this.wsDetected;
  }

  // Get entries with 4xx or 5xx status codes (for error analysis).
  getFailedCalls(): NetworkEntry[] {
    return this.entries.filter((e) => e.status >= 400);
  }
}

// ============================================
// Classification functions — Crash vs Handled errors, Network verdicts
// ============================================
// Used by executeTool.ts to decide what type of evidence to emit
// after an action button is clicked.

// --- Network-level classification ---
// Maps HTTP status codes to what they mean for verification:
// - 2xx/3xx → Feature works, got a valid response
// - 4xx → Backend EXISTS and validated/rejected input (positive evidence!)
// - 5xx → Server is crashing (negative evidence)
// - 0 calls → Button did nothing (suspicious / possible larp)
export type NetworkVerdict = 'functional' | 'functional_negative' | 'broken' | 'suspicious';

export function classifyNetworkResult(calls: NetworkEntry[]): NetworkVerdict {
  // No API calls at all → suspicious (button might do nothing)
  if (calls.length === 0) return 'suspicious';

  // Check what status codes we got
  const has5xx = calls.some((c) => c.status >= 500);
  const has4xx = calls.some((c) => c.status >= 400 && c.status < 500);
  const has2xx = calls.some((c) => c.status >= 200 && c.status < 400);

  // If we only got server errors (no successes), the backend is broken
  if (has5xx && !has2xx) return 'broken';

  // If we got client errors but no server errors, the backend validated input
  // and correctly rejected it. "Not found", "Invalid input", "Insufficient balance"
  // all mean the feature WORKS — the input was just wrong/missing.
  if (has4xx && !has5xx) return 'functional_negative';

  // Any 2xx/3xx means the feature is working
  return 'functional';
}

// --- Console-level classification ---
// Crash errors indicate a broken app — unhandled JS exceptions that mean
// code is failing, not that the user did something wrong.
const CRASH_PATTERNS: RegExp[] = [
  /TypeError/i,
  /ReferenceError/i,
  /SyntaxError/i,
  /RangeError/i,
  /uncaught/i,
  /unhandled/i,
  /stack trace/i,
  /Cannot read propert/i, // "Cannot read property/properties of undefined/null"
  /is not defined/i,
  /is not a function/i,
  /null is not an object/i,
  /undefined is not an object/i,
];

// Check if a console message indicates a real JS crash.
// Used to filter crash errors from regular warnings/info messages.
export function isCrashError(text: string): boolean {
  return CRASH_PATTERNS.some((p) => p.test(text));
}

// Handled errors in UI text mean the feature works — the input was just rejected.
// "Streamer not found" after searching = search feature is functional!
const HANDLED_ERROR_PATTERNS: RegExp[] = [
  /not found/i,
  /no results/i,
  /invalid/i,
  /incorrect/i,
  /insufficient/i,
  /try again/i,
  /does not exist/i,
  /not available/i,
  /expired/i,
  /already exists/i,
  /no data/i,
  /nothing found/i,
  /not recognized/i,
  /not supported/i,
];

// Check if a UI message indicates a handled/expected error response.
// These prove the feature is functional — it validated input and returned a meaningful message.
export function isHandledError(text: string): boolean {
  return HANDLED_ERROR_PATTERNS.some((p) => p.test(text));
}
