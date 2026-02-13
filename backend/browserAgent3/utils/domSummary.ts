// ============================================
// utils/domSummary.ts — DOM element extraction for AI context
// ============================================
// Extracts key DOM elements from the page — nav items, headings, buttons,
// links, inputs. This text summary is sent alongside screenshots so the AI
// knows what it can interact with.
//
// Uses a string-based page.evaluate() to avoid DOM type issues in the
// backend tsconfig (which has no DOM lib).

// Playwright Page type for the parameter
import { Page } from "playwright";

// Config for the max elements cap
import { MAX_DOM_ELEMENTS } from "../config";

export async function extractDOM(page: Page): Promise<string> {
  return page.evaluate(`
    (() => {
      const cap = ${MAX_DOM_ELEMENTS};
      const getText = (el) => {
        const text = (el.textContent || "").trim().replace(/\\s+/g, " ");
        return text.slice(0, 80);
      };

      const results = [];

      // Current page info
      results.push("Page: " + document.title);
      results.push("URL: " + location.href);
      results.push("");

      // Navigation items
      const navItems = Array.from(document.querySelectorAll("nav a, nav button"))
        .map(getText)
        .filter((t) => t.length > 0)
        .slice(0, cap);
      if (navItems.length > 0) {
        results.push("Navigation: " + navItems.join(" | "));
      }

      // Headings
      const headings = Array.from(document.querySelectorAll("h1, h2, h3"))
        .map(getText)
        .filter((t) => t.length > 0)
        .slice(0, cap);
      if (headings.length > 0) {
        results.push("Headings: " + headings.join(" | "));
      }

      // Buttons
      const buttons = Array.from(document.querySelectorAll("button, [role='button']"))
        .map(getText)
        .filter((t) => t.length > 0 && t.length < 50)
        .slice(0, cap);
      if (buttons.length > 0) {
        results.push("Buttons: " + buttons.join(" | "));
      }

      // Links (not in nav — we already captured those)
      const links = Array.from(document.querySelectorAll("a:not(nav a)"))
        .map((el) => {
          const text = getText(el);
          const href = el.getAttribute("href") || "";
          return text && href && !href.startsWith("#") ? text + " (" + href.slice(0, 60) + ")" : "";
        })
        .filter((t) => t.length > 0)
        .slice(0, cap);
      if (links.length > 0) {
        results.push("Links: " + links.join(" | "));
      }

      // Input fields
      const inputs = Array.from(document.querySelectorAll(
        "input:not([type='hidden']), textarea, [contenteditable='true']"
      ))
        .map((el) => {
          const placeholder = el.getAttribute("placeholder") || "";
          const label = el.getAttribute("aria-label") || "";
          const type = el.getAttribute("type") || el.tagName.toLowerCase();
          return placeholder || label || type;
        })
        .filter((t) => t.length > 0)
        .slice(0, cap);
      if (inputs.length > 0) {
        results.push("Input fields: " + inputs.join(" | "));
      }

      return results.join("\\n");
    })()
  `) as Promise<string>;
}
