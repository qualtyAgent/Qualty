// ============================================
// tools/typeText.ts — Type into an input field
// ============================================
// Identifies the field using a cascading strategy:
// 1. Role-based (if role provided): getByRole(role, { name: field })
// 2. By placeholder text: getByPlaceholder(field)
// 3. By label text: getByLabel(field)
// 4. By CSS selector: input/textarea with matching placeholder attribute
// 5. Fallback: first text input on the page
//
// The aria snapshot shows inputs like:
//   - textbox "Search tokens"
//   - searchbox "Enter amount"
// The LLM should pass role + field for precise targeting.

import { Page } from "playwright";

// Execute the "type_text" tool — type text into an input field.
// toolInput.field (required): Placeholder, label, or accessible name identifying the input.
// toolInput.text (required): The text to type into the field.
// toolInput.role (optional): The ARIA role from the snapshot (textbox, searchbox, spinbutton, etc.).
export async function executeTypeText(
  page: Page,
  toolInput: Record<string, unknown>,
): Promise<{ text: string; guidanceRequested: boolean }> {
  const field = toolInput.field as string;
  const text = toolInput.text as string;
  const role = toolInput.role as string | undefined;

  try {
    let locator;

    // --- Strategy 1: Role-based (when the LLM provides a role from the aria snapshot) ---
    // page.getByRole() targets elements by their ARIA role and accessible name.
    // "- textbox 'Search tokens'" → getByRole('textbox', { name: 'Search tokens' })
    if (role) {
      const candidate = page.getByRole(role as any, { name: field, exact: false }).first();
      if ((await candidate.count()) > 0) locator = candidate;
    }

    // --- Strategy 2: By placeholder text ---
    // Many input fields have placeholder="Search tokens..." which getByPlaceholder matches.
    if (!locator) {
      const candidate = page.getByPlaceholder(field, { exact: false }).first();
      if ((await candidate.count()) > 0) locator = candidate;
    }

    // --- Strategy 3: By label text ---
    // Some forms use <label> elements associated with inputs via htmlFor/aria-labelledby.
    if (!locator) {
      const candidate = page.getByLabel(field, { exact: false }).first();
      if ((await candidate.count()) > 0) locator = candidate;
    }

    // --- Strategy 4: CSS attribute selector ---
    // Direct CSS match on placeholder attribute (case-insensitive).
    if (!locator) {
      const candidate = page
        .locator(`input[placeholder*="${field}" i], textarea[placeholder*="${field}" i]`)
        .first();
      if ((await candidate.count()) > 0) locator = candidate;
    }

    // --- Strategy 5: Fallback — first text input on the page ---
    // Last resort: just grab the first visible text input.
    if (!locator) {
      locator = page.locator('input[type="text"], input:not([type]), textarea').first();
    }

    // Fill the field with the provided text (clears existing value first).
    await locator.fill(text, { timeout: 3000 });
    // Short wait for any onChange handlers or debounced search to fire
    await page.waitForTimeout(500);
    return { text: `Typed "${text}" into field "${field}".`, guidanceRequested: false };
  } catch {
    return {
      text: `Could not find input field matching "${field}"${role ? ` (tried role: ${role})` : ""}.`,
      guidanceRequested: false,
    };
  }
}
