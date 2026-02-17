// ============================================
// tools/gotoUrl.ts — Navigate to a URL
// ============================================

import { Page } from 'playwright';

// Config for page load timeout
import { PAGE_LOAD_TIMEOUT } from '../config';

// Execute the "goto_url" tool — navigate to a specific URL.
export async function executeGotoUrl(
  page: Page,
  toolInput: Record<string, unknown>,
): Promise<{ text: string; guidanceRequested: boolean }> {
  const url = toolInput.url as string;
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return { text: `Invalid URL scheme: ${parsed.protocol}. Only http/https allowed.`, guidanceRequested: false };
    }
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: PAGE_LOAD_TIMEOUT });
    await page.waitForTimeout(300);
    const status = response?.status();
    const statusText = typeof status === 'number' ? `HTTP ${status}` : 'HTTP unknown';
    return { text: `Navigated to ${url}. ${statusText}. Title: "${await page.title()}"`, guidanceRequested: false };
  } catch (err: any) {
    return { text: `Failed to navigate to ${url}: ${err.message}`, guidanceRequested: false };
  }
}
