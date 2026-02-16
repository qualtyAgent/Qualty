// ============================================
// tools/readPageText.ts — Read visible text from the page
// ============================================

import { Page } from "playwright";

// Execute the "read_page_text" tool — read visible text.
// Without 'near', returns full page text (truncated).
// With 'near', returns text from the container element matching that fragment.
export async function executeReadPageText(
  page: Page,
  toolInput: Record<string, unknown>,
): Promise<{ text: string; guidanceRequested: boolean }> {
  const near = toolInput.near as string | undefined;
  try {
    // JSON.stringify escapes quotes and control characters, but does NOT escape
    // backticks or ${. Both can break template literals. We manually escape them
    // so the resulting string is safe to interpolate into page.evaluate().
    const escapedNear = near ? JSON.stringify(near).replace(/`/g, "\\`").replace(/\$\{/g, "\\${") : "null";
    const text = (await page.evaluate(`
      (() => {
        const near = ${escapedNear};
        if (!near) return (document.body.innerText || "").slice(0, 4000);
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          if (node.textContent && node.textContent.includes(near)) {
            const container = node.parentElement?.closest("div, section, article, main, td, li") || node.parentElement;
            return (container?.innerText || "").slice(0, 2000);
          }
        }
        return "Could not find text containing " + JSON.stringify(near) + " on the page.";
      })()
    `)) as string;
    return { text, guidanceRequested: false };
  } catch (err: any) {
    return { text: `Failed to read text: ${err.message}`, guidanceRequested: false };
  }
}
