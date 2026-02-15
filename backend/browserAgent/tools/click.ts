// ============================================
// tools/click.ts — Click element by role+name or visible text
// ============================================
// Supports two modes:
// 1. Role-based (preferred): click({ role: "button", text: "Connect Wallet" })
//    Uses page.getByRole() — precise, maps directly from aria snapshot output.
// 2. Text-based (fallback): click({ text: "Swap Now" })
//    Uses page.getByText() — partial matching, same as the old behavior.
//
// The LLM reads the aria snapshot and sees entries like:
//   - button "Connect Wallet"
//   - link "Docs"
// It should pass role + text for precise targeting. If it omits role,
// we fall back to the text-based approach for backward compatibility.

import { Page } from "playwright";

// Execute the "click" tool — click an element by role+name or visible text.
// toolInput.text (required): The accessible name or visible text of the element.
// toolInput.role (optional): The ARIA role from the snapshot (button, link, heading, etc.).
export async function executeClick(
  page: Page,
  toolInput: Record<string, unknown>,
): Promise<{ text: string; guidanceRequested: boolean }> {
  const text = toolInput.text as string;
  const role = toolInput.role as string | undefined;

  // --- Strategy 1: Role-based click (when the LLM provides a role) ---
  // page.getByRole() targets elements by their ARIA role and accessible name.
  // This is the most reliable method because it matches exactly what the
  // aria snapshot shows — "- button 'X'" maps to getByRole('button', { name: 'X' }).
  if (role) {
    try {
      // Cast the role string to Playwright's expected type.
      // Playwright accepts roles like: 'button', 'link', 'heading', 'textbox',
      // 'checkbox', 'radio', 'tab', 'menuitem', 'navigation', 'list', etc.
      // If the LLM sends an invalid role, this will throw and we fall through.
      const locator = page.getByRole(role as any, { name: text, exact: false }).first();
      await locator.click({ timeout: 3000 });
      // Wait for the page to settle after clicking (navigation, SPA routing, etc.)
      await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
      // Extra short wait for dynamic content that loads after DOM is ready
      await page.waitForTimeout(300);
      return {
        text: `Clicked ${role} "${text}". Page updated. Current URL: ${page.url()}`,
        guidanceRequested: false,
      };
    } catch {
      // Role-based click failed — fall through to text-based approach below.
      // This handles cases where the role was wrong or the element disappeared.
    }
  }

  // --- Strategy 2: Text-based click (fallback, same as original behavior) ---
  // page.getByText() uses partial matching — "Swap" matches "Swap Now".
  // This is the fallback when no role is provided, or when role-based click fails.
  try {
    const locator = page.getByText(text, { exact: false }).first();
    await locator.click({ timeout: 3000 });
    await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(300);
    return {
      text: `Clicked "${text}". Page updated. Current URL: ${page.url()}`,
      guidanceRequested: false,
    };
  } catch {
    return {
      text: `Could not find or click element with text "${text}"${role ? ` (tried role: ${role})` : ""}.`,
      guidanceRequested: false,
    };
  }
}
