// ============================================
// tools/clipboardHook.ts — Intercept clipboard writes from Copy buttons
// ============================================
// Many web apps use navigator.clipboard.writeText() when you click a "Copy" button.
// Browser permissions can block clipboard.readText(), so we monkeypatch writeText()
// BEFORE the click to capture the written string into window.__lastCopiedText.
// After the click, we read that value back.
//
// This is injected deterministically (no LLM) whenever the click target contains "Copy".
// The captured string is then used for evidence emission (FIX 4).

import { Page } from 'playwright';

import { VerifyLogger } from '../logger';

// Check if a click target label contains "Copy" (case-insensitive).
// Used to decide whether to inject the clipboard hook before clicking.
export function isCopyAction(label: string): boolean {
  return label.toLowerCase().includes('copy');
}

// Inject the clipboard.writeText monkeypatch BEFORE a Copy click.
// Stores the last written string in window.__lastCopiedText so we can
// read it after the click without needing clipboard read permissions.
export async function injectClipboardHook(page: Page, vlog: VerifyLogger): Promise<void> {
  vlog.log('  [CLIPBOARD_HOOK_ENABLED] injecting writeText interceptor');
  try {
    await page.evaluate(`
      (() => {
        // Reset any previous captured value
        window.__lastCopiedText = null;

        // Store original writeText so we don't break the site's functionality
        const originalWriteText = navigator.clipboard.writeText.bind(navigator.clipboard);

        // Monkeypatch: capture the text, then call the original
        navigator.clipboard.writeText = async (text) => {
          window.__lastCopiedText = text;
          try {
            return await originalWriteText(text);
          } catch {
            // If the original fails (permissions), that's OK — we still captured the text
            return undefined;
          }
        };
      })()
    `);
  } catch (err: any) {
    // If injection fails (e.g., page navigated), log and continue — it's best-effort
    vlog.log(`  [CLIPBOARD_HOOK_ENABLED] injection failed: ${err.message}`);
  }
}

// Read the captured clipboard text AFTER a Copy click.
// Returns the captured string or null if nothing was written.
export async function readCapturedClipboard(page: Page, vlog: VerifyLogger): Promise<string | null> {
  try {
    const captured = await page.evaluate(`window.__lastCopiedText || null`);
    if (captured && typeof captured === 'string' && captured.length > 0) {
      vlog.log(`  [CLIPBOARD_CAPTURED] ${captured.slice(0, 200)}${captured.length > 200 ? '...' : ''}`);
      return captured;
    }
    vlog.log('  [CLIPBOARD_CAPTURED] nothing captured (null or empty)');
    return null;
  } catch (err: any) {
    vlog.log(`  [CLIPBOARD_CAPTURED] read failed: ${err.message}`);
    return null;
  }
}
