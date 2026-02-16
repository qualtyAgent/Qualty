// ============================================
// tools/openTab.ts — Open URL in new tab, read content, auto-close
// ============================================

import { BrowserContext } from 'playwright';

import { PAGE_LOAD_TIMEOUT } from '../config';

// Execute the "open_tab" tool — open a URL in a new browser tab,
// read its visible text content + title, then auto-close the tab.
export async function executeOpenTab(
  context: BrowserContext,
  toolInput: Record<string, unknown>,
): Promise<{ text: string; guidanceRequested: boolean }> {
  const url = toolInput.url as string;
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return { text: `Invalid URL scheme.`, guidanceRequested: false };
    }

    const newPage = await context.newPage();
    try {
      const response = await newPage.goto(url, { waitUntil: 'domcontentloaded', timeout: PAGE_LOAD_TIMEOUT });
      const status = response?.status() || 0;
      const title = await newPage.title();
      const text = (await newPage.evaluate("(document.body?.innerText || '').slice(0, 4000)")) as string;

      return {
        text: `\
Tab opened: ${url}
HTTP ${status}, Title: "${title}"
Content (${text.length} chars):
${text.slice(0, 4000)}`,
        guidanceRequested: false,
      };
    } finally {
      await newPage.close();
    }
  } catch (err: any) {
    return { text: `Failed to open tab for ${url}: ${err.message}`, guidanceRequested: false };
  }
}
