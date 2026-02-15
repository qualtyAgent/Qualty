// ============================================
// tools/scrollDown.ts — Scroll one viewport height
// ============================================

import { Page } from "playwright";

// Execute the "scroll_down" tool — scroll down one viewport height.
export async function executeScrollDown(page: Page): Promise<{ text: string; guidanceRequested: boolean }> {
  await page.evaluate("window.scrollBy(0, window.innerHeight)");
  await page.waitForTimeout(200);
  return { text: "Scrolled down one viewport.", guidanceRequested: false };
}
