// ============================================
// tools/click.ts — Click element by visible text
// ============================================

import { Page } from "playwright";

// Execute the "click" tool — click an element by its visible text.
// Partial matching — "Swap" matches "Swap Now".
export async function executeClick(
  page: Page,
  toolInput: Record<string, unknown>,
): Promise<{ text: string; guidanceRequested: boolean }> {
  const text = toolInput.text as string;
  try {
    const locator = page.getByText(text, { exact: false }).first();
    await locator.click({ timeout: 3000 });
    await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(300);
    return { text: `Clicked "${text}". Page updated. Current URL: ${page.url()}`, guidanceRequested: false };
  } catch {
    return { text: `Could not find or click element with text "${text}".`, guidanceRequested: false };
  }
}
