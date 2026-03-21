// ============================================
// tools/gotoUrl.ts — Navigate to a URL
// ============================================

import { Page } from 'playwright';

// Config for page load timeout
import { PAGE_LOAD_TIMEOUT } from '../config';

// Execute the "goto_url" tool — navigate to a specific URL.
export async function executeGotoUrl(page: Page, toolInput: Record<string, unknown>): Promise<{ text: string }> {
  const url = toolInput.url as string;
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return { text: `Invalid URL scheme: ${parsed.protocol}. Only http/https allowed.` };
    }
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: PAGE_LOAD_TIMEOUT });
    await page.waitForTimeout(300);
    const status = response?.status();
    const title = await page.title();
    let text = `Navigated to ${url}. HTTP ${status ?? 'unknown'}. Title: "${title}"`;
    if (status === 404) {
      text +=
        "\nThis does NOT prove the feature is missing — try navigating via the site's UI instead of guessing URLs.";
    } else if (status && status >= 500) {
      text += '\nThe server is having problems — this is a server error, not proof the feature is missing.';
    }
    return { text };
  } catch (err: any) {
    return { text: `Failed to navigate to ${url}: ${err.message}` };
  }
}
