// ============================================
// verify.ts — AI browser agent for claim verification
// ============================================
// This module is the core of the verification feature. It takes a list
// of claims (extracted from X/Twitter by twitter.ts) and a website URL,
// then uses an AI-controlled headless browser to visit the site and
// check whether the claims are actually true.
//
// How it works (agent loop):
// 1. Open the website in a headless Chromium browser
// 2. Take a screenshot + extract key DOM elements (nav, headings, buttons, links, inputs)
// 3. Send both to Claude Sonnet (vision + tool_use) with the list of unverified claims
// 4. Sonnet picks an action: click, type, scroll, read text, fetch data, navigate, verify, or finish
// 5. Execute that action in the browser
// 6. Repeat up to MAX_STEPS times or until all claims are resolved
//
// This is NOT a traditional automation script with hardcoded steps.
// The AI decides what to do at each step based on what it sees,
// making it adaptive to any website layout.

// Anthropic SDK for calling Claude Sonnet with vision + tool_use
import Anthropic from "@anthropic-ai/sdk";

// Node.js file system module for writing detailed debug logs
import fs from "fs";
import path from "path";

// Import our Playwright browser management functions
import { getPage, closePage } from "./browser";

// Import our verification result types
import { ClaimVerification, VerificationResult, ClaimStatus, VerifyClaim } from "./types";

// Playwright Page and BrowserContext types for type annotations
import { Page, BrowserContext } from "playwright";

// ============================================
// Constants
// ============================================

// Maximum number of agent steps (screenshot → AI decision → action).
// 7 steps with run_steps batching: navigate to feature (1-2), fetch data (1),
// batch test actions via run_steps (1), verify results (1). Tight limit forces efficiency.
const MAX_STEPS = 7;

// Timeout for the initial page load (in milliseconds).
// 15 seconds is generous — most sites load in 2-5s.
// We use "domcontentloaded" instead of "load" to not wait for
// all images/fonts, just the HTML and main scripts.
const PAGE_LOAD_TIMEOUT = 15_000;

// Timeout for each Claude Sonnet API call (20 seconds).
// Sonnet is slower than Haiku (~5s vs ~3s per call) but much better
// at reasoning about testing strategies for novel features.
const STEP_TIMEOUT = 20_000;

// Overall timeout for the entire verification run (90 seconds).
// Functional testing workflows need more time than simple navigation.
const TOTAL_TIMEOUT = 90_000;

// Timeout for the http_get tool (5 seconds per external API call).
const HTTP_GET_TIMEOUT = 5_000;

// Maximum number of DOM elements to extract per category.
// We cap this to keep the prompt size reasonable and avoid
// sending too many tokens to the LLM (which costs money and adds latency).
const MAX_DOM_ELEMENTS = 50;

// Create an Anthropic client instance. Like in twitter.ts,
// this reads ANTHROPIC_API_KEY from environment variables automatically.
const anthropic = new Anthropic();

// ============================================
// Verbose debug logger — writes detailed logs to /tmp/
// ============================================
// Each verification run gets its own timestamped log file with
// full prompts, screenshot sizes, Sonnet responses, tool results, and timing.
// Enable by setting VERIFY_VERBOSE=true in .env.
const VERBOSE = process.env.VERIFY_VERBOSE === "true";

class VerifyLogger {
  private lines: string[] = [];
  private file: string;
  private startTime: number;

  constructor(url: string) {
    const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const host = new URL(url.startsWith("http") ? url : "https://" + url).hostname.replace(/\./g, "-");
    const logsDir = path.resolve(__dirname, "..", "logs");
    if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });
    this.file = path.join(logsDir, `verify-${host}-${ts}.log`);
    this.startTime = Date.now();
    this.log(`=== Verification Log: ${url} ===`);
    this.log(`Started: ${new Date().toISOString()}`);
    this.log(`Max steps: ${MAX_STEPS}, Step timeout: ${STEP_TIMEOUT}ms, Total timeout: ${TOTAL_TIMEOUT}ms`);
    this.log("");
  }

  log(text: string) {
    const elapsed = ((Date.now() - this.startTime) / 1000).toFixed(1);
    const line = `[${elapsed}s] ${text}`;
    this.lines.push(line);
    if (VERBOSE) console.log(line);
  }

  section(title: string) {
    this.lines.push("");
    this.lines.push(`${"=".repeat(60)}`);
    this.lines.push(`  ${title}  (${((Date.now() - this.startTime) / 1000).toFixed(1)}s elapsed)`);
    this.lines.push(`${"=".repeat(60)}`);
    this.lines.push("");
  }

  flush() {
    try {
      fs.writeFileSync(this.file, this.lines.join("\n") + "\n");
      console.log(`[Verify] Full log written to: ${this.file}`);
    } catch (err: any) {
      console.error(`[Verify] Failed to write log: ${err.message}`);
    }
  }

  getPath() {
    return this.file;
  }
}

// ============================================
// Tool definitions for Claude tool_use
// ============================================
// These define the "tools" (actions) that the AI agent can take.
// Claude sees these definitions and decides which tool to call
// based on what it sees on the page and which claims still need checking.
//
// This is Claude's tool_use feature — the AI returns a structured
// "tool call" instead of plain text, and we execute it in the browser.
const TOOLS: Anthropic.Messages.Tool[] = [
  {
    name: "click_element",
    description:
      "Click a button, link, or navigation item on the page. Use the visible text of the element you want to click. Good for navigating to subpages or opening features.",
    input_schema: {
      type: "object" as const,
      properties: {
        // The visible text of the element to click (e.g. "Swap", "About", "Launch App")
        text: {
          type: "string",
          description: "The visible text of the button or link to click",
        },
      },
      required: ["text"],
    },
  },
  {
    name: "scroll_down",
    description:
      "Scroll down one viewport height to see more content below the fold. Use this when you need to see content further down the page.",
    input_schema: {
      type: "object" as const,
      properties: {},
      // No parameters needed — just scrolls down one viewport
    },
  },
  {
    name: "verify_claim",
    description:
      "Mark a claim as verified, unverified, or inconclusive based on what you see on the page. Provide evidence explaining your reasoning.",
    input_schema: {
      type: "object" as const,
      properties: {
        // Which claim to verify (0-based index into the claims array)
        claim_index: {
          type: "number",
          description: "The index of the claim to verify (0-based)",
        },
        // The verdict: did the website support the claim?
        status: {
          type: "string",
          enum: ["verified", "unverified", "inconclusive"],
          description:
            "verified = found evidence supporting the claim, unverified = found evidence contradicting it or feature clearly missing, inconclusive = couldn't determine",
        },
        // Human-readable explanation of what the agent saw
        evidence: {
          type: "string",
          description: "Brief description of what you found (or didn't find) on the page as evidence",
        },
      },
      required: ["claim_index", "status", "evidence"],
    },
  },
  {
    name: "finish",
    description:
      "Stop the verification process. Use when you've checked all claims you can, or when further navigation won't help. Any remaining unverified claims will be marked as inconclusive.",
    input_schema: {
      type: "object" as const,
      properties: {
        summary: {
          type: "string",
          description: "Brief summary of what you found on the website",
        },
      },
      required: ["summary"],
    },
  },
  {
    name: "type_text",
    description:
      "Type text into an input field. Identifies the field by its placeholder text, label, or nearby visible text. Clears any existing value first.",
    input_schema: {
      type: "object" as const,
      properties: {
        field: {
          type: "string",
          description:
            "The placeholder text, label, or nearby visible text that identifies the input field (e.g. 'Enter contract address', 'Search tokens')",
        },
        text: {
          type: "string",
          description: "The text to type into the field",
        },
      },
      required: ["field", "text"],
    },
  },
  {
    name: "goto_url",
    description:
      "Navigate to a specific URL. Use this to open generated widget URLs, deep links, or any URL you extracted from the page.",
    input_schema: {
      type: "object" as const,
      properties: {
        url: {
          type: "string",
          description: "The full URL to navigate to (must start with http:// or https://)",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "read_text",
    description:
      "Read visible text content from the page. Without 'near', returns the full page text. With 'near', returns text from the element containing that text fragment. Useful for reading generated URLs, data values, or specific content.",
    input_schema: {
      type: "object" as const,
      properties: {
        near: {
          type: "string",
          description:
            "Optional: a visible text fragment to scope the reading to. Returns text from the nearest container element.",
        },
      },
      required: [],
    },
  },
  {
    name: "http_get",
    description:
      "Make an HTTP GET request to a public API and return the JSON response. Use this to fetch test data from APIs like DexScreener, CoinGecko, etc. Only works with public endpoints (no auth).",
    input_schema: {
      type: "object" as const,
      properties: {
        url: {
          type: "string",
          description: "The API URL to fetch (must be https://)",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "get_pumpfun_live_token",
    description:
      "Get a currently live/trending token contract address from pump.fun. Returns a Solana token CA that can be used as test data for features like widget builders, buy bots, price trackers, etc.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "run_steps",
    description:
      "Execute a sequence of browser actions in order, without screenshots between them. Use when you can plan multiple steps ahead (e.g. type a value, click submit, select an option, click copy). Returns the result of each sub-step. If a sub-step fails, remaining steps are skipped.",
    input_schema: {
      type: "object" as const,
      properties: {
        steps: {
          type: "array",
          description: "Actions to execute in order",
          items: {
            type: "object",
            properties: {
              action: {
                type: "string",
                enum: ["click", "type", "scroll", "goto", "read"],
                description: "The browser action to perform",
              },
              text: {
                type: "string",
                description: "For click: element text. For type: text to enter. For read: optional 'near' scope.",
              },
              field: {
                type: "string",
                description: "For type: input field identifier (placeholder/label).",
              },
              url: {
                type: "string",
                description: "For goto: the URL to navigate to.",
              },
            },
            required: ["action"],
          },
        },
      },
      required: ["steps"],
    },
  },
];

// ============================================
// System prompt for the AI agent
// ============================================
// This tells Claude Sonnet how to behave as an autonomous functional
// testing agent. It navigates websites, decides how to test features,
// fetches test data, types into forms, reads outputs, and verifies
// that features actually produce real results — not just that UI exists.
const SYSTEM_PROMPT = `You are an autonomous web verification agent. You functionally test whether claims about a crypto project's website are true by actually using the features, not just seeing their UI.

Each step shows: a screenshot, DOM elements (including input fields), and unverified claims with navigation hints.

## Your approach

1. NAVIGATE to the feature's page (click nav links, not homepage marketing)
2. REASON about how to test the feature: What input does it need? Where can you get test data? What output should you check?
3. FUNCTIONALLY TEST when possible:
   - See an input field? Figure out what data it needs, fetch it (http_get or get_pumpfun_live_token), then type_text to fill it
   - See a generated URL, embed code, or output? Use read_text to capture it, then goto_url to verify it shows real data
   - See a form or builder? Complete the workflow end-to-end to confirm it produces results
4. VERIFY with evidence from your functional test — "I pasted token X, selected template Y, the generated URL shows live price data" is much stronger than "I see a form with inputs"
5. Combine actions: call verify_claim + click_element in the same response to save steps

## What counts as verified

STRONG evidence (functional test):
- You tested the feature and it produced correct output (real data, working URL, valid response)
- You completed a workflow and got the expected result

ACCEPTABLE evidence (UI confirmation):
- Working interactive UI on the feature's own page WITH input fields, configuration options, or live data visible
- Feature behind auth wall (login/signup gate) — the gate proves it exists

NOT enough evidence:
- Landing page marketing text describing the feature — click into it first
- "Coming soon" / placeholder / under construction = unverified
- Homepage alone — ALWAYS navigate to the feature page first

## Tools for test data

- get_pumpfun_live_token: Get a live Solana token CA for testing pump.fun/Solana features (widget builders, price trackers, buy bots, etc.)
- http_get: Fetch data from any public API (DexScreener, CoinGecko, etc.) when you need specific test data
- read_text: Read page content, generated URLs, or output values
- goto_url: Open generated URLs to verify they work

## Efficiency — CRITICAL

- Use run_steps (2+ actions) to batch browser actions into ONE step. Do NOT use run_steps for a single action.
  - Example: run_steps([type CA, click "Set Token", click "Simple Price", click "Copy URL"])
- After run_steps completes, IMMEDIATELY call verify_claim on the next step based on what you see. Do NOT keep exploring — verify with whatever evidence you have.
- Call MULTIPLE tools per step: run_steps + verify_claim, or get_pumpfun_live_token + click_element
- Fetch test data alongside navigation in the same step — they execute in parallel
- You MUST call verify_claim before running out of steps
- If run_steps fails partway, adjust based on the error`;

// ============================================
// DOM extraction — get key elements from the page
// ============================================
// This function runs inside the browser (via page.evaluate) and
// extracts the most important interactive elements from the page.
// We send this text summary alongside the screenshot so the AI
// knows exactly what elements it can interact with.
//
// We extract: nav items, headings, buttons, links — the things
// most likely to reveal features and help with navigation.
//
// NOTE: The code inside page.evaluate() runs in the BROWSER context,
// not in Node.js. Since our backend tsconfig doesn't include DOM types,
// we pass the extraction logic as a string to avoid TypeScript errors.
// This is a common pattern when using Playwright with server-only tsconfigs.
async function extractDOM(page: Page): Promise<string> {
  // page.evaluate() runs the given code INSIDE the browser's JavaScript context.
  // We use a string here instead of a function because the backend TypeScript
  // config doesn't include DOM types (document, window, etc. aren't defined).
  // The string is valid JavaScript that runs in the browser where DOM APIs exist.
  return page.evaluate(`
    (() => {
      const cap = ${MAX_DOM_ELEMENTS};
      const getText = (el) => {
        const text = (el.textContent || "").trim().replace(/\\s+/g, " ");
        return text.slice(0, 80);
      };

      const results = [];

      // Current page info — URL and title help the AI understand where it is
      results.push("Page: " + document.title);
      results.push("URL: " + location.href);
      results.push("");

      // Navigation items — <nav> elements contain the site's main navigation
      const navItems = Array.from(document.querySelectorAll("nav a, nav button"))
        .map(getText)
        .filter((t) => t.length > 0)
        .slice(0, cap);
      if (navItems.length > 0) {
        results.push("Navigation: " + navItems.join(" | "));
      }

      // Headings — h1, h2, h3 tell us what each section is about
      const headings = Array.from(document.querySelectorAll("h1, h2, h3"))
        .map(getText)
        .filter((t) => t.length > 0)
        .slice(0, cap);
      if (headings.length > 0) {
        results.push("Headings: " + headings.join(" | "));
      }

      // Buttons — often represent features (Swap, Trade, Stake, etc.)
      const buttons = Array.from(document.querySelectorAll("button, [role='button']"))
        .map(getText)
        .filter((t) => t.length > 0 && t.length < 50)
        .slice(0, cap);
      if (buttons.length > 0) {
        results.push("Buttons: " + buttons.join(" | "));
      }

      // Links — anchor tags that aren't in nav (we already captured nav links)
      const links = Array.from(document.querySelectorAll("a:not(nav a)"))
        .map((el) => {
          const text = getText(el);
          const href = el.getAttribute("href") || "";
          return text && href && !href.startsWith("#") ? text : "";
        })
        .filter((t) => t.length > 0)
        .slice(0, cap);
      if (links.length > 0) {
        results.push("Links: " + links.join(" | "));
      }

      // Input fields — forms, search boxes, token inputs, etc.
      // This lets the agent see what it can type into for functional testing.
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

// ============================================
// Screenshot capture — take a JPEG screenshot
// ============================================
// Takes a viewport screenshot of the current page and returns it
// as a base64-encoded JPEG string. JPEG is used instead of PNG
// because it's much smaller (~50-150KB vs 500KB+), which means
// faster API calls and lower costs when sending to the LLM.
async function takeScreenshot(page: Page): Promise<string> {
  // page.screenshot() captures the visible viewport area.
  // type: "jpeg" produces a compressed image (smaller file size).
  // quality: 50 keeps images readable while minimizing tokens sent to the LLM.
  const buffer = await page.screenshot({ type: "jpeg", quality: 50 });

  // Convert the binary buffer to a base64 string.
  // Base64 is a text encoding for binary data — the Anthropic API
  // expects images as base64 strings in the message content.
  return buffer.toString("base64");
}

// ============================================
// Safety check — detect Cloudflare challenge
// ============================================
// Some websites use Cloudflare's "Under Attack Mode" which shows
// a "Just a moment..." interstitial page instead of the actual site.
// Our headless browser can't solve these challenges, so we detect
// them early and return an error instead of wasting agent steps.
async function isCloudflareBlocked(page: Page): Promise<boolean> {
  // page.title() returns the <title> tag content of the page.
  // Cloudflare's challenge page always has "Just a moment" as the title.
  const title = await page.title();
  return title.toLowerCase().includes("just a moment");
}

// ============================================
// Execute a tool call — run the AI's chosen action in the browser
// ============================================
// Takes a tool name and its parameters, executes the action in Playwright,
// and returns a text result that gets sent back to the AI as the "tool result."
async function executeTool(
  page: Page,
  toolName: string,
  toolInput: Record<string, unknown>,
  results: ClaimVerification[],
  claims: VerifyClaim[],
): Promise<{ text: string; done: boolean }> {
  switch (toolName) {
    // ---- click_element: click a button/link by its visible text ----
    case "click_element": {
      const text = toolInput.text as string;
      try {
        // page.getByText() finds elements matching the given text.
        // { exact: false } allows partial matches (e.g. "Swap" matches "Swap Now").
        // .first() picks the first match if there are multiple.
        // .click() simulates a mouse click on that element.
        const locator = page.getByText(text, { exact: false }).first();

        // Wait up to 3 seconds for the element to become visible and clickable.
        // This handles cases where the element exists but is hidden or loading.
        await locator.click({ timeout: 3000 });

        // After clicking, wait a moment for the page to react.
        // Navigation or SPA route changes need a beat to load.
        // waitForLoadState("domcontentloaded") waits for the new page's
        // HTML to be parsed (but doesn't wait for all images/fonts).
        await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});

        // Small extra delay for SPA frameworks (React, Vue, etc.) that
        // render content asynchronously after the DOM loads.
        await page.waitForTimeout(300);

        return { text: `Clicked "${text}". Page updated.`, done: false };
      } catch {
        // If the element wasn't found or wasn't clickable, tell the AI.
        // It will adjust and try a different approach.
        return { text: `Could not find or click element with text "${text}".`, done: false };
      }
    }

    // ---- scroll_down: scroll one viewport height down ----
    case "scroll_down": {
      // page.evaluate() runs code inside the browser.
      // window.scrollBy(0, height) scrolls vertically by the viewport height.
      // window.innerHeight is the browser window's visible height in pixels.
      // We pass this as a string to avoid DOM type issues in the backend tsconfig.
      await page.evaluate("window.scrollBy(0, window.innerHeight)");

      // Wait a moment for lazy-loaded content to appear.
      await page.waitForTimeout(200);

      return { text: "Scrolled down one viewport.", done: false };
    }

    // ---- verify_claim: mark a claim as verified/unverified/inconclusive ----
    case "verify_claim": {
      const index = toolInput.claim_index as number;
      const status = toolInput.status as ClaimStatus;
      const evidence = toolInput.evidence as string;

      // Bounds check — make sure the claim index is valid
      if (index < 0 || index >= claims.length) {
        return { text: `Invalid claim index ${index}.`, done: false };
      }

      // Check if this claim was already verified (avoid duplicates)
      const alreadyDone = results.some((r) => r.claim === claims[index].claim);
      if (alreadyDone) {
        return { text: `Claim ${index} was already verified.`, done: false };
      }

      // Record the verification result using the short claim label
      results.push({
        claim: claims[index].claim,
        status,
        evidence,
      });

      console.log(`[Verify] Claim ${index}: ${status} — ${evidence}`);

      return {
        text: `Marked claim ${index} as ${status}.`,
        // If all claims are now resolved, we're done
        done: results.length >= claims.length,
      };
    }

    // ---- finish: the agent is done, stop the loop ----
    case "finish": {
      const summary = toolInput.summary as string;
      console.log(`[Verify] Agent finished: ${summary}`);
      return { text: "Verification complete.", done: true };
    }

    // ---- type_text: type into an input field identified by placeholder/label/nearby text ----
    case "type_text": {
      const field = toolInput.field as string;
      const text = toolInput.text as string;
      try {
        // Fallback chain: try placeholder → label → generic input filter
        let locator = page.getByPlaceholder(field, { exact: false }).first();
        if ((await locator.count()) === 0) {
          locator = page.getByLabel(field, { exact: false }).first();
        }
        if ((await locator.count()) === 0) {
          locator = page.locator("input, textarea").filter({ hasText: field }).first();
        }
        if ((await locator.count()) === 0) {
          // Last resort: try to find any visible input near text matching the field
          locator = page.locator(`input[placeholder*="${field}" i], textarea[placeholder*="${field}" i]`).first();
        }

        // fill() clears existing value and types the new text, dispatches input/change events
        await locator.fill(text, { timeout: 3000 });

        // Wait for autocomplete dropdowns, validation, or other reactions
        await page.waitForTimeout(500);

        return { text: `Typed "${text}" into field "${field}".`, done: false };
      } catch {
        return { text: `Could not find input field matching "${field}".`, done: false };
      }
    }

    // ---- goto_url: navigate to a specific URL ----
    case "goto_url": {
      const url = toolInput.url as string;
      try {
        // Validate URL scheme — only allow http/https
        const parsed = new URL(url);
        if (!["http:", "https:"].includes(parsed.protocol)) {
          return { text: `Invalid URL scheme: ${parsed.protocol}. Only http/https allowed.`, done: false };
        }

        await page.goto(url, { waitUntil: "domcontentloaded", timeout: PAGE_LOAD_TIMEOUT });
        await page.waitForTimeout(300); // SPA hydration wait

        return { text: `Navigated to ${url}.`, done: false };
      } catch (err: any) {
        return { text: `Failed to navigate to ${url}: ${err.message}`, done: false };
      }
    }

    // ---- read_text: read visible text from the page, optionally scoped ----
    // Uses string-based page.evaluate() to avoid DOM type issues (backend tsconfig has no DOM lib)
    case "read_text": {
      const near = toolInput.near as string | undefined;
      try {
        // Escape the near string for safe injection into the evaluate script
        const escapedNear = near ? JSON.stringify(near) : "null";
        const text = (await page.evaluate(`
          (() => {
            const near = ${escapedNear};
            if (!near) {
              return (document.body.innerText || "").slice(0, 4000);
            }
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

        return { text: text, done: false };
      } catch (err: any) {
        return { text: `Failed to read text: ${err.message}`, done: false };
      }
    }

    // ---- http_get: fetch JSON from a public API ----
    case "http_get": {
      const url = toolInput.url as string;
      try {
        // Validate URL scheme
        const parsed = new URL(url);
        if (!["http:", "https:"].includes(parsed.protocol)) {
          return { text: `Invalid URL scheme. Only http/https allowed.`, done: false };
        }

        // Fetch with timeout
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), HTTP_GET_TIMEOUT);

        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timeout);

        const body = await res.text();
        const truncated = body.slice(0, 4000);

        return {
          text: `HTTP ${res.status} from ${parsed.hostname}:\n${truncated}`,
          done: false,
        };
      } catch (err: any) {
        return { text: `HTTP GET failed for ${url}: ${err.message}`, done: false };
      }
    }

    // ---- get_pumpfun_live_token: fetch a currently live streaming token from pump.fun ----
    case "get_pumpfun_live_token": {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), HTTP_GET_TIMEOUT);

        // Pump.fun's search endpoint filtered for currently livestreaming tokens.
        // Requires origin header to pass CORS checks.
        const res = await fetch(
          "https://frontend-api-v3.pump.fun/coins/search-unrestricted?limit=1&offset=0&includeNsfw=false&order=desc&currentlyLive=true&sort=featured",
          {
            signal: controller.signal,
            headers: {
              accept: "*/*",
              origin: "https://pump.fun",
              "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
            },
          },
        );
        clearTimeout(timeout);

        if (!res.ok) {
          return { text: `pump.fun API returned ${res.status}. Endpoint may need updating.`, done: false };
        }

        const data = await res.json();
        const token = Array.isArray(data) ? data[0] : data;
        const address = token?.mint || "";
        const name = token?.name || "Unknown";
        const symbol = token?.symbol || "???";

        if (!address) {
          return {
            text: `Could not extract token address from pump.fun response. Raw: ${JSON.stringify(data).slice(0, 500)}`,
            done: false,
          };
        }

        return {
          text: `Live pump.fun token: ${name} ($${symbol})\nContract address: ${address}\nThis token is currently livestreaming on pump.fun. Use this CA for testing features that need a Solana/pump.fun token.`,
          done: false,
        };
      } catch (err: any) {
        return { text: `Failed to fetch pump.fun live token: ${err.message}`, done: false };
      }
    }

    // ---- run_steps: execute a sequence of browser actions without intermediate LLM calls ----
    case "run_steps": {
      const steps = toolInput.steps as Array<{ action: string; text?: string; field?: string; url?: string }>;
      const stepResults: string[] = [];

      for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        let subToolName: string;
        let subToolInput: Record<string, unknown>;

        switch (s.action) {
          case "click":
            subToolName = "click_element";
            subToolInput = { text: s.text };
            break;
          case "type":
            subToolName = "type_text";
            subToolInput = { field: s.field, text: s.text };
            break;
          case "scroll":
            subToolName = "scroll_down";
            subToolInput = {};
            break;
          case "goto":
            subToolName = "goto_url";
            subToolInput = { url: s.url };
            break;
          case "read":
            subToolName = "read_text";
            subToolInput = { near: s.text };
            break;
          default:
            stepResults.push(`${i + 1}. Unknown action: ${s.action}`);
            continue;
        }

        const result = await executeTool(page, subToolName, subToolInput, results, claims);
        stepResults.push(`${i + 1}. ${s.action}: ${result.text}`);

        // Stop on failure — don't blindly continue clicking after an error
        if (result.text.includes("Could not find") || result.text.includes("Failed to")) {
          stepResults.push(`Stopped: step ${i + 1} failed.`);
          break;
        }
      }

      return { text: stepResults.join("\n"), done: false };
    }

    // Unknown tool — shouldn't happen, but handle gracefully
    default:
      return { text: `Unknown tool: ${toolName}`, done: false };
  }
}

// ============================================
// Main exported function: verifyClaims
// ============================================
// This is the function that index.ts calls. It orchestrates the
// entire browser agent loop:
// 1. Open the website
// 2. Loop: screenshot → AI decision → execute action
// 3. Return per-claim results
//
// Parameters:
//   claims     — Array of {claim, verify} objects from twitter.ts
//   websiteUrl — The project's website URL to visit and verify against
//
// Returns a VerificationResult with per-claim verdicts and metadata.
export async function verifyClaims(claims: VerifyClaim[], websiteUrl: string): Promise<VerificationResult> {
  // Track when we started for the totalTimeMs calculation
  const startTime = Date.now();

  // Verbose debug logger — writes everything to /tmp/verify-*.log
  const vlog = new VerifyLogger(websiteUrl);
  vlog.log(`Claims to verify (${claims.length}):`);
  claims.forEach((c, i) => vlog.log(`  [${i}] "${c.claim}" — hint: "${c.verify}"`));

  // Array to collect per-claim results as the agent verifies them
  const results: ClaimVerification[] = [];

  // Track how many agent steps we've used
  let stepsUsed = 0;

  // Cost tracking — accumulate tokens across all Sonnet calls
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let llmCalls = 0;

  // Variables for the browser page and context — declared outside
  // try/catch so we can clean up in the finally block.
  let page: Page | null = null;
  let context: BrowserContext | null = null;

  try {
    // ---- Validate the URL ----
    // Only allow http:// and https:// URLs to prevent file:// or javascript: attacks.
    // new URL() parses the string — if it's invalid, it throws (caught below).
    const parsed = new URL(websiteUrl.startsWith("http") ? websiteUrl : "https://" + websiteUrl);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      return {
        verified: claims.map((c) => ({
          claim: c.claim,
          status: "inconclusive" as ClaimStatus,
          evidence: "Invalid URL scheme",
        })),
        stepsUsed: 0,
        totalTimeMs: Date.now() - startTime,
        error: "Invalid URL scheme — only http/https allowed",
      };
    }

    // ---- Launch browser and navigate to the website ----
    console.log(`[Verify] Starting verification for ${websiteUrl} with ${claims.length} claims`);

    // Get a fresh browser page (launches Chromium on first call)
    const tBrowser = Date.now();
    const pageResult = await getPage();
    page = pageResult.page;
    context = pageResult.context;
    vlog.log(`Browser page ready (${Date.now() - tBrowser}ms)`);

    // Block fonts, media, and off-domain images to speed up page load.
    // The agent doesn't need web fonts or hero videos to verify features.
    const targetHost = parsed.hostname;
    let blockedCount = 0;
    await page.route("**/*", (route) => {
      const type = route.request().resourceType();
      if (type === "font" || type === "media") {
        blockedCount++;
        return route.abort();
      }
      if (type === "image") {
        try {
          const imgHost = new URL(route.request().url()).hostname;
          if (!imgHost.includes(targetHost) && !targetHost.includes(imgHost)) {
            blockedCount++;
            return route.abort();
          }
        } catch {
          /* keep on parse failure */
        }
      }
      return route.continue();
    });

    // Navigate to the website. page.goto() loads the URL in the browser.
    // waitUntil: "domcontentloaded" means we don't wait for all images,
    // just the HTML structure and main scripts. timeout prevents hanging.
    const tNav = Date.now();
    await page.goto(parsed.href, {
      waitUntil: "domcontentloaded",
      timeout: PAGE_LOAD_TIMEOUT,
    });

    // Freeze animations/transitions so screenshots are stable and fast
    await page.addStyleTag({
      content:
        "*, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }",
    });

    // Brief wait for SPA frameworks (React, Vue, Next.js, etc.)
    // to hydrate — they often render content after the initial HTML loads.
    await page.waitForTimeout(300);
    vlog.log(`Page loaded: ${parsed.href} (${Date.now() - tNav}ms, ${blockedCount} resources blocked)`);

    // ---- Check for Cloudflare blocking ----
    // If Cloudflare's challenge page is showing, we can't access the real site.
    // Return all claims as inconclusive with an error message.
    if (await isCloudflareBlocked(page)) {
      console.log("[Verify] Cloudflare challenge detected, aborting");
      return {
        verified: claims.map((c) => ({
          claim: c.claim,
          status: "inconclusive" as ClaimStatus,
          evidence: "Website is behind Cloudflare protection — could not access",
        })),
        stepsUsed: 0,
        totalTimeMs: Date.now() - startTime,
        error: "Website is behind Cloudflare protection",
      };
    }

    // ---- Agent loop ----
    // Each iteration: screenshot → Sonnet → execute tools → repeat.
    // Optimization: when none of the tools changed the page (e.g. data fetch,
    // verify_claim), we skip the screenshot on the next iteration and let
    // Sonnet continue from the tool results alone. This saves ~7s per skip.

    const messages: Anthropic.Messages.MessageParam[] = [];

    // Tools that DON'T change the visible page — no screenshot needed after these
    const NON_VISUAL_TOOLS = new Set(["verify_claim", "finish", "get_pumpfun_live_token", "http_get", "read_text"]);

    // Track whether the last step changed the page (if not, skip screenshot)
    let needsScreenshot = true;

    for (let step = 0; step < MAX_STEPS; step++) {
      if (Date.now() - startTime > TOTAL_TIMEOUT) {
        console.log("[Verify] Total timeout reached, stopping");
        vlog.log("TIMEOUT — total time exceeded");
        break;
      }

      stepsUsed = step + 1;
      vlog.section(`STEP ${stepsUsed}/${MAX_STEPS}`);
      console.log(`[Verify] Step ${stepsUsed}/${MAX_STEPS}`);

      // Build unresolved claims list (needed for both screenshot and non-screenshot paths)
      const unresolvedClaims = claims
        .map((c, i) => {
          const done = results.some((r) => r.claim === c.claim);
          return done ? null : `[${i}] ${c.claim} — Hint: ${c.verify}`;
        })
        .filter(Boolean)
        .join("\n");

      if (!unresolvedClaims) {
        console.log("[Verify] All claims resolved");
        vlog.log("All claims resolved — stopping");
        break;
      }

      // ---- Build user message for this step ----
      const tStepStart = Date.now();
      let tScreenshot = 0;

      if (needsScreenshot) {
        // Page changed — take fresh screenshot + DOM extraction
        const [screenshot, domSummary] = await Promise.all([takeScreenshot(page), extractDOM(page)]);
        tScreenshot = Date.now() - tStepStart;

        const screenshotKB = Math.round((screenshot.length * 3) / 4 / 1024);
        vlog.log(`Screenshot: ${screenshotKB}KB JPEG (${tScreenshot}ms)`);
        vlog.log(`DOM Summary:\n${domSummary}`);

        // Strip old screenshots to keep context lean
        for (const msg of messages) {
          if (msg.role === "user" && Array.isArray(msg.content)) {
            msg.content = msg.content.map((block) =>
              block.type === "image" ? { type: "text" as const, text: "[previous screenshot]" } : block,
            );
          }
        }

        const userText = `Step ${stepsUsed}/${MAX_STEPS}\n\nDOM Summary:\n${domSummary}\n\nUnverified claims:\n${unresolvedClaims}`;
        vlog.log(`--- SENT TO SONNET (user message) ---`);
        vlog.log(`[Screenshot: ${screenshotKB}KB JPEG image]`);
        vlog.log(userText);
        vlog.log(`--- END USER MESSAGE ---`);

        messages.push({
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: "image/jpeg", data: screenshot },
            },
            {
              type: "text",
              text: userText,
            },
          ],
        });
      } else {
        // Page didn't change — skip screenshot, just add claims context.
        const userText = `Step ${stepsUsed}/${MAX_STEPS} (page unchanged)\n\nUnverified claims:\n${unresolvedClaims}`;
        vlog.log("Screenshot: SKIPPED (no visual tools last step)");
        vlog.log(`--- SENT TO SONNET (user message, text-only) ---`);
        vlog.log(userText);
        vlog.log(`--- END USER MESSAGE ---`);

        messages.push({
          role: "user",
          content: userText,
        });
      }

      // ---- Call Claude Sonnet ----
      const tApiStart = Date.now();
      vlog.log(`Calling Sonnet (model: claude-sonnet-4-5-20250929, max_tokens: 1024)...`);
      let response: Anthropic.Messages.Message;
      try {
        const timeoutPromise = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("Sonnet timeout")), STEP_TIMEOUT),
        );

        response = await Promise.race([
          anthropic.messages.create({
            model: "claude-sonnet-4-5-20250929",
            max_tokens: 1024,
            system: SYSTEM_PROMPT,
            tools: TOOLS,
            messages,
          }),
          timeoutPromise,
        ]);
      } catch (err: any) {
        console.error(`[Verify] Sonnet call failed at step ${stepsUsed}:`, err.message);
        vlog.log(`SONNET ERROR: ${err.message}`);
        break;
      }

      const tApi = Date.now() - tApiStart;
      llmCalls++;
      totalInputTokens += response.usage?.input_tokens || 0;
      totalOutputTokens += response.usage?.output_tokens || 0;
      vlog.log(
        `Sonnet responded (${tApi}ms, stop_reason: ${response.stop_reason}, input_tokens: ${response.usage?.input_tokens}, output_tokens: ${response.usage?.output_tokens})`,
      );

      // Log full Sonnet response
      vlog.log(`--- SONNET RESPONSE ---`);
      for (const block of response.content) {
        if (block.type === "text") {
          vlog.log(`[text] ${block.text}`);
        } else if (block.type === "tool_use") {
          vlog.log(`[tool_use] ${block.name}(${JSON.stringify(block.input)})`);
        }
      }
      vlog.log(`--- END SONNET RESPONSE ---`);

      // Add assistant response to conversation history
      messages.push({ role: "assistant", content: response.content });

      // Find all tool_use blocks
      const toolUses = response.content.filter(
        (block): block is Anthropic.Messages.ToolUseBlock => block.type === "tool_use",
      );

      if (toolUses.length === 0) {
        console.log("[Verify] No tool call in response, continuing");
        vlog.log("WARNING: No tool calls in response — nudging agent");
        messages.push({
          role: "user",
          content: "Please use one of the available tools to continue verification.",
        });
        needsScreenshot = true;
        continue;
      }

      // Execute each tool call and collect results
      const tToolStart = Date.now();
      const toolResults: Anthropic.Messages.ToolResultBlockParam[] = [];
      let done = false;
      let anyVisualTool = false;

      for (const toolUse of toolUses) {
        console.log(`[Verify] Tool: ${toolUse.name}`, toolUse.input);
        const tOneToolStart = Date.now();

        const { text: toolResultText, done: toolDone } = await executeTool(
          page,
          toolUse.name,
          toolUse.input as Record<string, unknown>,
          results,
          claims,
        );

        const tOneTool = Date.now() - tOneToolStart;
        vlog.log(`Tool: ${toolUse.name} (${tOneTool}ms)`);
        vlog.log(`  Input: ${JSON.stringify(toolUse.input)}`);
        vlog.log(`  Result: ${toolResultText.slice(0, 500)}${toolResultText.length > 500 ? "..." : ""}`);

        toolResults.push({
          type: "tool_result",
          tool_use_id: toolUse.id,
          content: toolResultText,
        });

        if (toolDone) done = true;
        if (!NON_VISUAL_TOOLS.has(toolUse.name)) anyVisualTool = true;
      }

      const tTool = Date.now() - tToolStart;
      const tStep = Date.now() - tStepStart;
      vlog.log(`--- STEP ${stepsUsed} TIMING ---`);
      vlog.log(`  Screenshot: ${tScreenshot}ms | API: ${tApi}ms | Tools: ${tTool}ms | Total: ${tStep}ms`);
      console.log(
        `[Verify] Step ${stepsUsed}/${MAX_STEPS} timing: screenshot=${tScreenshot}ms api=${tApi}ms tools=${tTool}ms total=${tStep}ms`,
      );

      // Send all tool results back
      messages.push({ role: "user", content: toolResults });

      // Decide if next step needs a screenshot
      needsScreenshot = anyVisualTool;

      if (done) {
        vlog.log("Agent signaled done — exiting loop");
        break;
      }
    }
  } catch (err: any) {
    // Something went wrong at the top level (browser launch, page navigation, etc.)
    console.error("[Verify] Verification error:", err.message);
    vlog.log(`ERROR: ${err.message}`);

    // Return partial results with an error message.
    // Any claims not yet verified become inconclusive.
    const verifiedLabels = new Set(results.map((r) => r.claim));
    for (const c of claims) {
      if (!verifiedLabels.has(c.claim)) {
        results.push({
          claim: c.claim,
          status: "inconclusive",
          evidence: `Verification interrupted: ${err.message}`,
        });
      }
    }

    const apiCost = (totalInputTokens / 1_000_000) * 3 + (totalOutputTokens / 1_000_000) * 15;

    vlog.section("FINAL RESULTS (error path)");
    results.forEach((r) => vlog.log(`  ${r.status}: "${r.claim}" — ${r.evidence.slice(0, 200)}`));
    vlog.log(
      `\nCost: ${llmCalls} LLM calls, ${totalInputTokens} input + ${totalOutputTokens} output tokens, $${apiCost.toFixed(4)}`,
    );
    vlog.flush();

    return {
      verified: results,
      stepsUsed,
      totalTimeMs: Date.now() - startTime,
      apiCost,
      llmCalls,
      error: err.message,
    };
  } finally {
    // ---- Clean up ----
    // Always close the browser context when we're done, whether
    // the verification succeeded or failed. This frees memory
    // and prevents resource leaks.
    if (context) {
      await closePage(context);
    }
  }

  // ---- Handle unresolved claims ----
  // If the agent ran out of steps or finished early, some claims
  // might not have been verified. Mark those as inconclusive.
  const verifiedLabels = new Set(results.map((r) => r.claim));
  for (const c of claims) {
    if (!verifiedLabels.has(c.claim)) {
      results.push({
        claim: c.claim,
        status: "inconclusive",
        evidence: "Agent did not find enough evidence to verify or refute this claim",
      });
    }
  }

  const totalMs = Date.now() - startTime;
  const apiCost = (totalInputTokens / 1_000_000) * 3 + (totalOutputTokens / 1_000_000) * 15;
  console.log(
    `[Verify] Done: ${stepsUsed} steps, ${totalMs}ms, ${results.length} claims, ${llmCalls} LLM calls, $${apiCost.toFixed(4)}`,
  );

  vlog.section("FINAL RESULTS");
  results.forEach((r) => vlog.log(`  ${r.status}: "${r.claim}" — ${r.evidence.slice(0, 200)}`));
  vlog.log(`\nTotal: ${stepsUsed} steps, ${totalMs}ms, ${results.length} claims`);
  vlog.log(
    `Cost: ${llmCalls} LLM calls, ${totalInputTokens} input + ${totalOutputTokens} output tokens, $${apiCost.toFixed(4)}`,
  );
  vlog.flush();

  return {
    verified: results,
    stepsUsed,
    totalTimeMs: totalMs,
    apiCost,
    llmCalls,
  };
}
