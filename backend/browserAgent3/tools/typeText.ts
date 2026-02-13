// ============================================
// tools/typeText.ts — Type into an input field
// ============================================

import { Page } from "playwright";

// Execute the "type_text" tool — type text into an input field.
// Identifies the field by placeholder text, label, or nearby visible text.
export async function executeTypeText(
  page: Page,
  toolInput: Record<string, unknown>,
): Promise<{ text: string; guidanceRequested: boolean }> {
  const field = toolInput.field as string;
  const text = toolInput.text as string;
  try {
    // Try multiple strategies to find the input field
    let locator = page.getByPlaceholder(field, { exact: false }).first();
    if ((await locator.count()) === 0) locator = page.getByLabel(field, { exact: false }).first();
    if ((await locator.count()) === 0)
      locator = page.locator(`input[placeholder*="${field}" i], textarea[placeholder*="${field}" i]`).first();
    if ((await locator.count()) === 0)
      locator = page.locator('input[type="text"], input:not([type]), textarea').first();

    await locator.fill(text, { timeout: 3000 });
    await page.waitForTimeout(500);
    return { text: `Typed "${text}" into field "${field}".`, guidanceRequested: false };
  } catch {
    return { text: `Could not find input field matching "${field}".`, guidanceRequested: false };
  }
}
