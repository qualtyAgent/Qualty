// ============================================
// utils/screenshot.ts — Viewport screenshot helper
// ============================================
// Takes a viewport screenshot as a base64 JPEG string.
// JPEG at quality 50 keeps images small (~20-50KB) for faster API calls.

// Playwright Page type for the parameter
import { Page } from "playwright";

export async function takeScreenshot(page: Page): Promise<string> {
  const buffer = await page.screenshot({ type: "jpeg", quality: 50 });
  return buffer.toString("base64");
}
