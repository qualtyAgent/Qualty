// ============================================
// tools/connectWallet.ts — Connect the session wallet to the current page
// ============================================
// Triggers the injected Phantom mock's connect() flow via page.evaluate.
// This tool is the Investigator's primary way to bypass wallet-connect
// auth gates — sites that require a connected wallet before showing content.
//
// Strategy: JS-first connect via window.solana.connect(), with a click
// fallback if the page's SPA framework doesn't react to the JS approach.
//
// Key behaviors:
//   - Idempotent: safe to call multiple times (returns current state if already connected)
//   - Auto-emits structured evidence about the connection result
//   - Returns an updatedSnapshot so the investigator loop refreshes its refs
//   - No addresses in human-facing logs (per locked decision)

import { Page } from 'playwright';

import { VLog } from '../logger';
import { EvidenceArtifact, SnapshotResult } from '../types';
import { extractDOM } from '../utils/domSummary';
// Import ToolResult from executeTool so our return type matches the dispatcher
import { ToolResult } from './executeTool';

// ============================================
// page.evaluate JS snippets — run in the BROWSER context
// ============================================
// These are string-based evaluate calls because the browser context doesn't
// have Node.js types. Using arrow functions would cause TypeScript to complain
// about missing `window` and `document` types in the Node.js compilation target.

// Check if the wallet provider exists and whether it's already connected.
// Returns { exists: boolean, connected: boolean, publicKey: string | null }.
const CHECK_WALLET_STATE_JS = `
(() => {
  const solana = window.solana;
  if (!solana) return { exists: false, connected: false, publicKey: null };
  return {
    exists: true,
    connected: !!solana.isConnected,
    publicKey: solana.publicKey ? solana.publicKey.toString() : null,
  };
})()
`;

// Call window.solana.connect() and return the result.
// Returns { connected: boolean, publicKey: string | null, error?: string }.
const CONNECT_WALLET_JS = `
(async () => {
  try {
    const resp = await window.solana.connect();
    return {
      connected: true,
      publicKey: resp.publicKey ? resp.publicKey.toString() : null,
    };
  } catch (err) {
    return {
      connected: false,
      publicKey: null,
      error: (err && err.message) || 'connect() failed',
    };
  }
})()
`;

// Re-broadcast connection events for apps that subscribe to provider events
// after their own connection state machine runs.
const REBROADCAST_CONNECT_EVENTS_JS = `
(() => {
  try {
    const solana = window.solana;
    if (!solana || !solana.publicKey) return { ok: false, reason: 'no-provider-or-public-key' };
    if (typeof solana.emit === 'function') {
      solana.emit('connect', solana.publicKey);
      solana.emit('accountChanged', solana.publicKey);
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: (err && err.message) || 'rebroadcast failed' };
  }
})()
`;

// Search for a "Connect Wallet" button in the DOM.
// Returns { found: boolean, tag: string | null, text: string | null }.
// Fix #18a: Broadened regex to match wallet-adapter defaults and decorated labels.
// Added: `select\s*wallet` (wallet-adapter default), emoji/symbol prefix tolerance
// via `.replace(/[^\w\s]/g, '')` strip before matching. This catches labels like
// "◎ Connect" (solrefund.fun) and "Select Wallet" (molt.id).
const FIND_CONNECT_BUTTON_JS = `
(() => {
  const elements = document.querySelectorAll('button, a, [role="button"]');
  const wallets = 'phantom|backpack|solflare';
  const re = new RegExp(
    'connect\\\\s*wallet|^connect$|select\\\\s*wallet' +
    '|connect\\\\s+with\\\\s+(' + wallets + '|browser\\\\s*wallet)' +
    '|sign\\\\s+in\\\\s+with\\\\s+(' + wallets + ')', 'i'
  );
  for (const el of elements) {
    const raw = (el.textContent || '').trim();
    const cleaned = raw.replace(/[^\\w\\s]/g, '').trim();
    if (re.test(raw) || re.test(cleaned)) {
      return {
        found: true,
        tag: el.tagName.toLowerCase(),
        text: raw.slice(0, 50),
      };
    }
  }
  return { found: false, tag: null, text: null };
})()
`;

// Fix #18b: Find wallet option and tag it for Playwright native click.
// Previous approach used el.click() inside page.evaluate(), but untrusted JS clicks
// don't trigger React wallet-adapter's onSelect(wallet) handler. Instead, we tag
// the found element with a data attribute, then click it from Node.js using
// Playwright's .locator().click() — which produces a trusted pointer event.
//
// Two-pass priority: first try Phantom-specific patterns (our mock), then fall
// back to broader patterns (Solflare, Browser Wallet, etc.). This ensures we
// always target our injected Phantom mock, not a real extension.
// Returns { found: boolean, text: string | null }.
const FIND_WALLET_OPTION_JS = `
(() => {
  const sel = 'button, [role="button"], li, div, span, [data-testid*="wallet"], [class*="wallet"]';
  const elements = document.querySelectorAll(sel);

  // Pass 1: Phantom-specific (our injected mock — highest priority)
  const phantomRe = /phantom|detected/i;
  for (const el of elements) {
    const text = (el.textContent || el.getAttribute('aria-label') || '').trim();
    if (text && phantomRe.test(text)) {
      el.setAttribute('data-wallet-option', '1');
      return { found: true, text: text.slice(0, 80) };
    }
  }

  // Pass 2: Broader patterns (fallback for non-standard modal layouts)
  const broadRe = /browser\\s*wallet|injected|backpack|solflare/i;
  for (const el of elements) {
    const text = (el.textContent || el.getAttribute('aria-label') || '').trim();
    if (text && broadRe.test(text)) {
      el.setAttribute('data-wallet-option', '1');
      return { found: true, text: text.slice(0, 80) };
    }
  }

  return { found: false, text: null };
})()
`;

// Assess whether the app UI still appears wallet-gated after provider connect.
// This prevents false positives where a wallet picker/modal changed the DOM
// but the feature still says "Connect wallet to ...".
const ASSESS_SITE_WALLET_STATE_JS = `
(() => {
  const bodyText = (document.body?.innerText || '').replace(/\\s+/g, ' ').trim();
  const lowered = bodyText.toLowerCase();

  const controls = Array.from(document.querySelectorAll('button, a, [role="button"]'))
    .map((el) => (el.textContent || el.getAttribute('aria-label') || '').trim())
    .filter(Boolean);

  const connectControlLabels = controls
    .filter((label) => /(^connect$|connect\\s*wallet)/i.test(label))
    .slice(0, 8);

  const walletOptionLabels = Array.from(
    document.querySelectorAll(
      '[role="menuitem"], [role="option"], li, button, [data-testid*="wallet"], [class*="wallet"]',
    ),
  )
    .map((el) => (el.textContent || el.getAttribute('aria-label') || '').trim())
    .filter((label) => /phantom|browser\\s*wallet|injected|detected\\s*wallet|backpack|solflare/i.test(label))
    .slice(0, 8);

  const hasConnectWalletText = /connect\\s+wallet/i.test(lowered);
  const hasWalletGatePhrase =
    /connect\\s+wallet\\s+to\\s+(buy|chat|play|continue|access|start|proceed)/i.test(lowered) ||
    /wallet\\s+required/i.test(lowered);

  return {
    hasConnectWalletText,
    hasWalletGatePhrase,
    connectControlLabels,
    walletOptionLabels,
    textPreview: bodyText.slice(0, 280),
  };
})()
`;

// ============================================
// Type for the wallet state check result
// ============================================
interface WalletCheckResult {
  exists: boolean;
  connected: boolean;
  publicKey: string | null;
}

// Type for the connect result
interface ConnectResult {
  connected: boolean;
  publicKey: string | null;
  error?: string;
}

// Type for the button search result
interface ButtonSearchResult {
  found: boolean;
  tag: string | null;
  text: string | null;
}

interface EventRebroadcastResult {
  ok: boolean;
  reason?: string;
}

interface SiteWalletStateResult {
  hasConnectWalletText: boolean;
  hasWalletGatePhrase: boolean;
  connectControlLabels: string[];
  walletOptionLabels: string[];
  textPreview: string;
}

function isSiteStillWalletGated(state: SiteWalletStateResult): boolean {
  // Strong gate phrase wins immediately ("connect wallet to buy/play/...").
  if (state.hasWalletGatePhrase) return true;
  // Generic "connect wallet" text + active connect controls usually means not connected in-app yet.
  if (state.hasConnectWalletText && state.connectControlLabels.length > 0) return true;
  return false;
}

// Best-effort click helper used by connect fallback paths.
async function clickByPattern(page: Page, pattern: RegExp, timeoutMs: number = 1500): Promise<boolean> {
  const candidates = [
    page.getByRole('button', { name: pattern }).first(),
    page.getByRole('link', { name: pattern }).first(),
    page.getByText(pattern).first(),
  ];
  for (const locator of candidates) {
    try {
      await locator.click({ timeout: timeoutMs });
      return true;
    } catch {
      // Try next locator
    }
  }
  return false;
}

// ============================================
// executeConnectWallet — Main handler for the connect_wallet tool
// ============================================
// Called by executeTool when the Investigator uses the connect_wallet tool.
// Attempts to connect the mock Phantom wallet to the current page.
//
// Flow:
//   1. Check if already connected (idempotent)
//   2. Check if window.solana exists (provider guard)
//   3. Snapshot pre-connect state for change detection
//   4. Call window.solana.connect() via page.evaluate (JS-first)
//   5. Wait for SPA framework to react
//   6. Snapshot post-connect state and compare hashes
//   7. If page didn't change, try click fallback (find "Connect Wallet" button)
//   8. Emit structured evidence about the result
//   9. Return tool result with updatedSnapshot
export async function executeConnectWallet(
  page: Page,
  evidence: EvidenceArtifact[],
  vlog: VLog,
): Promise<ToolResult & { updatedSnapshot?: SnapshotResult }> {
  // --- 1. Idempotent pre-check: already connected? ---
  // Check if the Phantom mock reports isConnected = true and has a publicKey.
  // If so, skip the connect flow entirely — just return current state.
  const preCheck: WalletCheckResult = await page.evaluate(CHECK_WALLET_STATE_JS);

  // --- 2. No provider guard ---
  // If window.solana doesn't exist, the wallet mock wasn't injected for this scan.
  // This happens when wallet capabilities are disabled or injection failed.
  if (!preCheck.exists) {
    return {
      text: 'No wallet provider available for this scan.',
      guidanceRequested: false,
    };
  }

  // --- Idempotent return: already connected (only when site is not wallet-gated) ---
  // Provider-level connected is not enough; some sites still show a wallet gate in UI.
  // We only short-circuit when the page no longer appears wallet-gated.
  const preSiteState = (await page.evaluate(ASSESS_SITE_WALLET_STATE_JS)) as SiteWalletStateResult;
  const preSiteGated = isSiteStillWalletGated(preSiteState);

  if (preCheck.connected && preCheck.publicKey && !preSiteGated) {
    const shortAddr = preCheck.publicKey.slice(0, 8) + '...';
    return {
      text: `Wallet already connected (${shortAddr}).`,
      guidanceRequested: false,
    };
  }

  if (preCheck.connected && preCheck.publicKey && preSiteGated) {
    vlog.log(
      `  [connect_wallet] provider already connected but app still gated (controls=${
        preSiteState.connectControlLabels.join(' | ') || 'none'
      })`,
    );
  }

  // --- 3. Pre-connect snapshot hash (for change detection) ---
  // Capture the current page state so we can detect if the page reacted
  // to the wallet connection by comparing hashes before and after.
  vlog.human('Connecting wallet...');
  const preSnapshot = await extractDOM(page);
  const preHash = preSnapshot.hash;

  // Connection result is populated by either existing provider state, UI-first flow, or JS fallback.
  let connectResult: ConnectResult =
    preCheck.connected && preCheck.publicKey
      ? { connected: true, publicKey: preCheck.publicKey }
      : { connected: false, publicKey: null };
  let connectedVia = preCheck.connected ? 'provider-preconnected' : 'none';

  // --- 4. UI-first connect path ---
  // Some dApps manage wallet state in their own adapter layer and react better
  // to the site's Connect button flow than direct provider.connect().
  // Match common patterns: "Connect Wallet", "Connect", "Connect with Phantom",
  // "Sign in with Phantom", etc. — many crypto sites use wallet-specific labels.
  // Combined pattern: "Connect Wallet", "Connect" (standalone), "Select Wallet"
  // (wallet-adapter default), "Connect with Phantom", "Sign in with Phantom".
  // Fix #18a: added `select\s*wallet`, relaxed `^connect$` to allow emoji/symbol
  // prefixes (e.g. "◎ Connect"). Playwright's getByText matches partial text, so
  // the `^` anchor would fail on decorated labels — removed in favor of word-boundary.
  const wallets = 'phantom|backpack|solflare';
  const walletConnectRe = new RegExp(
    `connect\\s*wallet|select\\s*wallet` +
      `|connect\\s+with\\s+(${wallets}|browser\\s*wallet)` +
      `|sign\\s+in\\s+with\\s+(${wallets})`,
    'i',
  );
  const clickedConnectUi = await clickByPattern(page, walletConnectRe);

  // Track whether a wallet-adapter modal option was clicked (hoisted for Fix #18c).
  // Used in step 5 to decide whether to skip the raw JS connect fallback.
  let adapterModalClicked = false;

  if (clickedConnectUi) {
    connectedVia = 'ui-click';
    vlog.log('  [connect_wallet] UI-first connect click dispatched');
    await page.waitForTimeout(400);

    // If a wallet chooser modal appears, find the Phantom/detected wallet option
    // and click it with Playwright's native click (trusted event). The JS eval tags
    // the element with data-wallet-option="1", then Playwright clicks it from Node.js.
    // This is necessary because React wallet-adapter ignores untrusted el.click() calls.
    const optionResult = (await page.evaluate(FIND_WALLET_OPTION_JS)) as {
      found: boolean;
      text: string | null;
    };
    if (optionResult.found) {
      try {
        // Playwright native click produces a trusted pointer event that React picks up
        await page.locator('[data-wallet-option="1"]').click({ timeout: 2000 });
        adapterModalClicked = true;
        vlog.log(`  [connect_wallet] wallet option clicked (Playwright): "${optionResult.text}"`);
        await page.waitForTimeout(600);
      } catch {
        vlog.log(`  [connect_wallet] Playwright click on wallet option failed, trying JS fallback`);
        // Fallback: direct JS click (may not work on React adapters, but worth trying)
        await page.evaluate(`document.querySelector('[data-wallet-option="1"]')?.click()`);
        adapterModalClicked = true;
        await page.waitForTimeout(600);
      } finally {
        // Clean up the data attribute
        await page
          .evaluate(`document.querySelector('[data-wallet-option]')?.removeAttribute('data-wallet-option')`)
          .catch(() => {});
      }
    }

    const uiCheck: WalletCheckResult = await page.evaluate(CHECK_WALLET_STATE_JS);
    if (uiCheck.connected && uiCheck.publicKey) {
      connectResult = { connected: true, publicKey: uiCheck.publicKey };
    }
  }

  // --- 5. JS connect fallback (Fix #18c: skip when adapter modal was used) ---
  // If UI-first path did not establish provider-level connection, call connect() directly.
  // EXCEPTION: If we clicked a wallet option in the adapter modal (optionResult.clicked),
  // the adapter is handling the connection internally via its React state management.
  // Calling window.solana.connect() directly would bypass the adapter's state, leaving
  // the UI still gated even though the provider reports isConnected=true.
  // In that case, give the adapter more time and re-check before giving up.
  if (!connectResult.connected) {
    // If the adapter modal was used, wait longer for the adapter's React state to sync.
    // The adapter's connect() flow triggers React context updates asynchronously.
    if (adapterModalClicked) {
      vlog.log('  [connect_wallet] Adapter modal click detected — waiting for React state sync');
      await page.waitForTimeout(1200);
      const adapterCheck: WalletCheckResult = await page.evaluate(CHECK_WALLET_STATE_JS);
      if (adapterCheck.connected && adapterCheck.publicKey) {
        connectResult = { connected: true, publicKey: adapterCheck.publicKey };
        connectedVia = 'adapter-modal';
      }
    }

    // Only fall back to raw JS connect when no adapter modal was involved.
    // When the adapter modal was used but didn't result in connection, don't
    // override with direct provider.connect() — it would bypass React state.
    if (!connectResult.connected && !adapterModalClicked) {
      const jsResult: ConnectResult = await page.evaluate(CONNECT_WALLET_JS);
      if (!jsResult.connected) {
        vlog.log(`  [connect_wallet] JS connect failed: ${jsResult.error}`);
        return {
          text: `Wallet connect failed: ${jsResult.error}`,
          guidanceRequested: false,
        };
      }
      connectResult = jsResult;
      connectedVia = 'js-connect';
    }
  }

  // --- 6. Re-broadcast provider events ---
  // Some wallet adapters bind to event streams and miss earlier connect transitions.
  const rebroadcast = (await page.evaluate(REBROADCAST_CONNECT_EVENTS_JS)) as EventRebroadcastResult;
  if (!rebroadcast.ok) {
    vlog.log(`  [connect_wallet] event rebroadcast skipped: ${rebroadcast.reason}`);
  }

  // --- 7. Wait for SPA reaction ---
  // Give the page's frontend framework (React, Vue, Svelte, etc.) time to
  // detect the wallet connection event and update the DOM. 800ms is a balance
  // between speed (we don't want to wait too long) and reliability (some SPAs
  // debounce state updates or run animations after wallet events).
  await page.waitForTimeout(800);

  // --- 8. Post-connect snapshot and hash comparison ---
  // Capture the page state after connect and compare with pre-connect.
  // If the hash changed, the page reacted (new buttons, content, etc.).
  let postSnapshot = await extractDOM(page);
  let pageChanged = postSnapshot.hash !== preHash;

  // --- 9. Click fallback (if page didn't react) ---
  // Some sites don't listen for the programmatic connect() event — they only
  // update when the user clicks their "Connect Wallet" UI button. In this case,
  // we try to find and click that button as a fallback.
  if (!pageChanged) {
    vlog.log(`  [connect_wallet] Page did not react (${connectedVia}), trying click fallback...`);

    // Wait a bit more in case the SPA was just slow
    await page.waitForTimeout(400);

    // Re-snapshot to check if it changed during the extra wait
    const midSnapshot = await extractDOM(page);
    if (midSnapshot.hash !== preHash) {
      // Page finally reacted during the extra wait
      postSnapshot = midSnapshot;
      pageChanged = true;
    } else {
      // Still no change — try to find a "Connect Wallet" button and click it
      // Use page.evaluate to search the DOM for a matching button
      const buttonFound: ButtonSearchResult = await page.evaluate(FIND_CONNECT_BUTTON_JS);

      if (buttonFound.found) {
        vlog.log(`  [connect_wallet] Found "${buttonFound.text}" ${buttonFound.tag}, clicking...`);
        try {
          const clicked = await clickByPattern(page, /connect\s*wallet|select\s*wallet/i, 3000);
          if (!clicked) throw new Error('Connect control not clickable');

          // Wait for the page to react to the button click
          await page.waitForTimeout(800);

          // Take another snapshot to check for changes
          const postClickSnapshot = await extractDOM(page);
          if (postClickSnapshot.hash !== preHash) {
            postSnapshot = postClickSnapshot;
            pageChanged = true;
            vlog.log('  [connect_wallet] Click fallback succeeded — page content changed');
          } else {
            vlog.log('  [connect_wallet] Click fallback did not change page content');
          }
        } catch (err: any) {
          // Click failed — the button might be overlaid, removed, or not clickable
          vlog.log(`  [connect_wallet] Click fallback failed: ${err.message}`);
        }
      } else {
        vlog.log('  [connect_wallet] No "Connect Wallet" button found for click fallback');
      }
    }
  }

  // --- 10. Site-level gate check (avoid false positives from wallet pickers/menus) ---
  const postSiteState = (await page.evaluate(ASSESS_SITE_WALLET_STATE_JS)) as SiteWalletStateResult;
  const siteStillGated = isSiteStillWalletGated(postSiteState);
  const walletConnectedForApp = pageChanged && !siteStillGated;

  if (siteStillGated) {
    vlog.log(
      `  [connect_wallet] app still wallet-gated after provider connect ` +
        `(connectControls=${postSiteState.connectControlLabels.join(' | ') || 'none'}; ` +
        `walletOptions=${postSiteState.walletOptionLabels.join(' | ') || 'none'})`,
    );
  }

  // --- 11. Auto-emit evidence about the connection result ---
  // Push structured evidence using the established pattern from executeTool.ts.
  // This evidence will be evaluated by the Judge when making the final verdict.
  // Wallet connection is a prerequisite step (like navigating to a page), not proof
  // that any feature works. Cap at interaction_possible / medium to prevent success-lock
  // from firing on wallet connection alone — the actual feature behind the gate
  // (e.g. an AI chat, a swap UI) still needs to be tested by the investigator.
  evidence.push({
    type: 'ui',
    stage: walletConnectedForApp ? 'interaction_possible' : 'execution_attempted',
    claim_fragment: 'wallet-connect auth gate',
    location: page.url(),
    payload: walletConnectedForApp
      ? 'Wallet connected successfully. Page content changed after connection.'
      : siteStillGated
        ? 'Wallet provider connected, but UI still shows wallet-connect gate (likely wallet picker/menu only).'
        : 'Wallet connected (window.solana.isConnected=true) but page UI did not change.',
    strength: 'medium',
  });

  // --- 12. Minimal user-facing log ---
  // Per locked decision: no addresses in human-facing logs (they're long hex strings
  // that add noise to the user's scan progress view).
  if (walletConnectedForApp) {
    vlog.human('Wallet connected.');
  } else if (siteStillGated) {
    vlog.human('Wallet provider connected, but app still requires wallet connection.');
  } else {
    vlog.human('Wallet connected (page did not react).');
  }

  // --- 13. Build summary and return ---
  // Build a descriptive text for the Investigator to read in its next step.
  // Include whether the page changed so the agent knows if it needs to re-check content.
  const shortAddr = connectResult.publicKey ? connectResult.publicKey.slice(0, 8) + '...' : 'unknown';
  const summary = walletConnectedForApp
    ? `Wallet connected (${shortAddr}). Page content updated — take a snapshot to see new state.`
    : siteStillGated
      ? `Wallet provider connected (${shortAddr}), but app UI still shows wallet-connect gate. ` +
        `This may be a wallet picker/menu state, not a completed in-app connection.`
      : `Wallet connected (${shortAddr}) but page didn't react. ` +
        `Site may not support wallet integration or may need a page refresh.`;

  // Always return updatedSnapshot so the investigator loop gets fresh refs
  // after the page state change (or the current state if no change).
  return {
    text: summary,
    guidanceRequested: false,
    updatedSnapshot: postSnapshot,
  };
}
