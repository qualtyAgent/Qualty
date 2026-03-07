// ============================================
// tools/dismissOverlay.ts — Dismiss popups, modals, cookie banners
// ============================================

import { Page } from 'playwright';

// Execute the "dismiss_overlay" tool — dismiss cookie banners, modals,
// consent dialogs, or any overlay blocking the page.
export async function executeDismissOverlay(page: Page): Promise<{ text: string; guidanceRequested: boolean }> {
  // Try common dismiss button texts
  const dismissTexts = [
    'Accept',
    'Accept All',
    'Accept all cookies',
    'Got it',
    'I agree',
    'Close',
    'Dismiss',
    'OK',
    '×',
    '✕',
  ];
  for (const text of dismissTexts) {
    try {
      const loc = page.getByText(text, { exact: false }).first();
      if ((await loc.count()) > 0) {
        await loc.click({ timeout: 1000 });
        await page.waitForTimeout(200);
        return { text: `Dismissed overlay by clicking "${text}".`, guidanceRequested: false };
      }
    } catch {
      continue;
    }
  }

  // Try CSS selectors for common overlay close buttons
  const selectors = [
    '[class*="cookie"] button',
    '[class*="consent"] button',
    '[aria-label*="close" i]',
    '[class*="modal"] [class*="close"]',
    'button[class*="dismiss"]',
    '[class*="overlay"] button',
  ];
  for (const sel of selectors) {
    try {
      const loc = page.locator(sel).first();
      if ((await loc.count()) > 0) {
        await loc.click({ timeout: 1000 });
        await page.waitForTimeout(200);
        return { text: `Dismissed overlay using selector "${sel}".`, guidanceRequested: false };
      }
    } catch {
      continue;
    }
  }

  // Fallback: press Escape then click the page body.
  // Handles dropdowns, autocomplete menus, and popups that dismiss on
  // outside click or Escape but don't have a visible close button.
  try {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    // Click the page body at a safe coordinate to dismiss click-outside menus.
    // (10, 10) targets the top-left corner — unlikely to hit an interactive element.
    await page.mouse.click(10, 10);
    await page.waitForTimeout(200);
    return { text: 'Pressed Escape and clicked page body to dismiss overlay.', guidanceRequested: false };
  } catch {
    // Escape/click failed — nothing more we can do
  }

  return { text: 'No overlay found to dismiss.', guidanceRequested: false };
}
