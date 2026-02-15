// ============================================
// tools/dismissOverlay.ts — Dismiss popups, modals, cookie banners
// ============================================

import { Page } from "playwright";

// Execute the "dismiss_overlay" tool — dismiss cookie banners, modals,
// consent dialogs, or any overlay blocking the page.
export async function executeDismissOverlay(page: Page): Promise<{ text: string; guidanceRequested: boolean }> {
  // Try common dismiss button texts
  const dismissTexts = [
    "Accept",
    "Accept All",
    "Accept all cookies",
    "Got it",
    "I agree",
    "Close",
    "Dismiss",
    "OK",
    "×",
    "✕",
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

  return { text: "No overlay found to dismiss.", guidanceRequested: false };
}
