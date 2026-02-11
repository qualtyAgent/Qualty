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
// 2. Take a screenshot + extract key DOM elements (nav, headings, buttons, links)
// 3. Send both to Claude Haiku (vision + tool_use) with the list of unverified claims
// 4. Haiku picks an action: click something, scroll down, verify a claim, or finish
// 5. Execute that action in the browser
// 6. Repeat up to 8 times or until all claims are resolved
//
// This is NOT a traditional automation script with hardcoded steps.
// The AI decides what to do at each step based on what it sees,
// making it adaptive to any website layout.

// Anthropic SDK for calling Claude Haiku with vision + tool_use
import Anthropic from "@anthropic-ai/sdk";

// Import our Playwright browser management functions
import { getPage, closePage } from "./browser";

// Import our verification result types
import { ClaimVerification, VerificationResult, ClaimStatus } from "./types";

// Playwright Page and BrowserContext types for type annotations
import { Page, BrowserContext } from "playwright";

// ============================================
// Constants
// ============================================

// Maximum number of agent steps (screenshot → AI decision → action).
// 8 steps is enough to navigate most sites: load page, check nav,
// click into 2-3 subpages, and verify several claims.
const MAX_STEPS = 8;

// Timeout for the initial page load (in milliseconds).
// 15 seconds is generous — most sites load in 2-5s.
// We use "domcontentloaded" instead of "load" to not wait for
// all images/fonts, just the HTML and main scripts.
const PAGE_LOAD_TIMEOUT = 15_000;

// Timeout for each Claude Haiku API call (10 seconds).
// Haiku is fast (~1-3s typically), so 10s is a safe upper bound.
const HAIKU_TIMEOUT = 10_000;

// Overall timeout for the entire verification run (60 seconds).
// This prevents a single check from hanging forever if something goes wrong.
const TOTAL_TIMEOUT = 60_000;

// Maximum number of DOM elements to extract per category.
// We cap this to keep the prompt size reasonable and avoid
// sending too many tokens to Haiku (which costs money and adds latency).
const MAX_DOM_ELEMENTS = 50;

// Create an Anthropic client instance. Like in twitter.ts,
// this reads ANTHROPIC_API_KEY from environment variables automatically.
const anthropic = new Anthropic();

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
        // A brief summary of what the agent did and found
        summary: {
          type: "string",
          description: "Brief summary of what you found on the website",
        },
      },
      required: ["summary"],
    },
  },
];

// ============================================
// System prompt for the AI agent
// ============================================
// This tells Claude Haiku how to behave as a browser agent.
// It sees a screenshot + DOM summary at each step and decides
// what to do next. The prompt keeps it focused on verifying claims
// rather than exploring aimlessly.
const SYSTEM_PROMPT = `You are a web verification agent. You visit crypto project websites to check whether claims made on X/Twitter are actually true.

At each step you see:
1. A screenshot of the current page
2. A summary of interactive elements (navigation items, headings, buttons, links)
3. The list of claims that still need verification

Your job:
- Navigate the website to find evidence for or against each claim
- Look for features, products, or content that match the claims
- Use click_element to navigate to relevant pages (e.g. click "Swap" to verify a swap feature claim)
- Use scroll_down if you need to see content below the fold
- Use verify_claim when you have enough evidence to judge a claim
- Use finish when you've checked everything you can

Tips:
- Check the navigation bar first — it usually reveals what features exist
- "Coming soon" or "under development" pages count as unverified (the feature doesn't exist yet)
- If a page has a swap interface, trading charts, or liquidity forms, that's strong evidence
- A landing page that only has marketing text is weaker evidence than a functional app
- Don't spend too many steps on one claim — move on if you can't find evidence quickly
- Be efficient — you have a limited number of steps`;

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
// faster API calls and lower costs when sending to Haiku.
async function takeScreenshot(page: Page): Promise<string> {
  // page.screenshot() captures the visible viewport area.
  // type: "jpeg" produces a compressed image (smaller file size).
  // quality: 75 is a good balance between size and visual clarity.
  const buffer = await page.screenshot({ type: "jpeg", quality: 75 });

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
  claims: string[],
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
        await page.waitForTimeout(1000);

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
      // Many sites load images and content as you scroll (infinite scroll,
      // lazy loading, etc.), so we give it 500ms to render.
      await page.waitForTimeout(500);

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
      const alreadyDone = results.some((r) => r.claim === claims[index]);
      if (alreadyDone) {
        return { text: `Claim ${index} was already verified.`, done: false };
      }

      // Record the verification result
      results.push({
        claim: claims[index], // The original claim text
        status, // verified / unverified / inconclusive
        evidence, // What the agent saw as evidence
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
//   claims     — Array of claim strings from twitter.ts (e.g. "Project claims to have a swap feature")
//   websiteUrl — The project's website URL to visit and verify against
//
// Returns a VerificationResult with per-claim verdicts and metadata.
export async function verifyClaims(claims: string[], websiteUrl: string): Promise<VerificationResult> {
  // Track when we started for the totalTimeMs calculation
  const startTime = Date.now();

  // Array to collect per-claim results as the agent verifies them
  const results: ClaimVerification[] = [];

  // Track how many agent steps we've used
  let stepsUsed = 0;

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
          claim: c,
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
    const pageResult = await getPage();
    page = pageResult.page;
    context = pageResult.context;

    // Navigate to the website. page.goto() loads the URL in the browser.
    // waitUntil: "domcontentloaded" means we don't wait for all images,
    // just the HTML structure and main scripts. timeout prevents hanging.
    await page.goto(parsed.href, {
      waitUntil: "domcontentloaded",
      timeout: PAGE_LOAD_TIMEOUT,
    });

    // Wait an extra second for SPA frameworks (React, Vue, Next.js, etc.)
    // to hydrate — they often render content after the initial HTML loads.
    await page.waitForTimeout(1500);

    // ---- Check for Cloudflare blocking ----
    // If Cloudflare's challenge page is showing, we can't access the real site.
    // Return all claims as inconclusive with an error message.
    if (await isCloudflareBlocked(page)) {
      console.log("[Verify] Cloudflare challenge detected, aborting");
      return {
        verified: claims.map((c) => ({
          claim: c,
          status: "inconclusive" as ClaimStatus,
          evidence: "Website is behind Cloudflare protection — could not access",
        })),
        stepsUsed: 0,
        totalTimeMs: Date.now() - startTime,
        error: "Website is behind Cloudflare protection",
      };
    }

    // ---- Agent loop ----
    // This is the core loop where the AI agent makes decisions.
    // Each iteration: screenshot → AI → execute action → repeat.
    //
    // The conversation history (messages array) accumulates so the AI
    // has context from previous steps. It starts with a user message
    // containing the first screenshot, then alternates:
    //   user (screenshot) → assistant (tool call) → user (tool result + new screenshot) → ...
    //
    // We use Anthropic's tool_use feature: the AI returns a tool_use
    // content block instead of plain text, telling us what action to take.

    // Start the conversation with the initial state (screenshot + DOM + claims)
    const messages: Anthropic.Messages.MessageParam[] = [];

    for (let step = 0; step < MAX_STEPS; step++) {
      // Check the overall timeout — abort if we've been running too long
      if (Date.now() - startTime > TOTAL_TIMEOUT) {
        console.log("[Verify] Total timeout reached, stopping");
        break;
      }

      stepsUsed = step + 1;
      console.log(`[Verify] Step ${stepsUsed}/${MAX_STEPS}`);

      // ---- Capture current page state ----
      // Take a screenshot and extract DOM elements in parallel
      // for efficiency (they don't depend on each other).
      const [screenshot, domSummary] = await Promise.all([takeScreenshot(page), extractDOM(page)]);

      // Build the list of claims that haven't been verified yet.
      // This shrinks as the agent verifies claims, so the AI knows
      // which ones still need attention.
      const unresolvedClaims = claims
        .map((claim, i) => {
          // Check if this claim already has a result
          const done = results.some((r) => r.claim === claim);
          return done ? null : `[${i}] ${claim}`;
        })
        .filter(Boolean) // Remove nulls (already-verified claims)
        .join("\n");

      // If all claims are resolved, we're done — no need for more steps
      if (!unresolvedClaims) {
        console.log("[Verify] All claims resolved");
        break;
      }

      // ---- Build the user message for this step ----
      // The message contains:
      // 1. The screenshot (as a base64 image — Haiku can "see" it using vision)
      // 2. The DOM summary (text — for precise element identification)
      // 3. The list of unresolved claims
      const userContent: Anthropic.Messages.ContentBlockParam[] = [
        // The screenshot as a base64-encoded JPEG image.
        // Claude's vision capability lets it "see" and understand the page.
        {
          type: "image",
          source: {
            type: "base64",
            media_type: "image/jpeg",
            data: screenshot,
          },
        },
        // Text context: DOM elements and remaining claims
        {
          type: "text",
          text: `DOM Summary:\n${domSummary}\n\nUnverified claims:\n${unresolvedClaims}`,
        },
      ];

      // Add this as a user message to the conversation.
      // On the first step, this is the only message. On subsequent steps,
      // the conversation already has previous assistant/user exchanges.
      messages.push({ role: "user", content: userContent });

      // ---- Call Claude Haiku ----
      // Send the conversation + tools to Haiku and ask it to pick an action.
      // The AI will return a tool_use block telling us what to do.
      let response: Anthropic.Messages.Message;
      try {
        // Create a promise that rejects after HAIKU_TIMEOUT milliseconds.
        // This prevents a slow API call from holding up the entire loop.
        // Promise.race() returns whichever promise resolves/rejects first.
        const timeoutPromise = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("Haiku timeout")), HAIKU_TIMEOUT),
        );

        response = await Promise.race([
          anthropic.messages.create({
            model: "claude-sonnet-4-5-20250929", // Sonnet = smarter, better at nuanced analysis
            max_tokens: 512, // Keep responses short (we just need tool calls)
            system: SYSTEM_PROMPT, // The agent behavior prompt
            tools: TOOLS, // The available actions the AI can take
            messages, // Full conversation history
          }),
          timeoutPromise,
        ]);
      } catch (err: any) {
        console.error(`[Verify] Haiku call failed at step ${stepsUsed}:`, err.message);
        break; // Stop the loop if the API call fails
      }

      // ---- Process the AI's response ----
      // The response contains content blocks. We look for tool_use blocks
      // (the AI's chosen action) and execute them.
      //
      // The response might also contain text blocks (the AI's reasoning),
      // which we include in the conversation history but don't act on.

      // Add the full assistant response to the conversation history.
      // This is important so the AI has context in the next step.
      messages.push({ role: "assistant", content: response.content });

      // Find the tool_use block in the response (if any)
      const toolUse = response.content.find(
        (block): block is Anthropic.Messages.ToolUseBlock => block.type === "tool_use",
      );

      // If the AI didn't call any tool, it might have just sent text.
      // We'll continue the loop and try again with a fresh screenshot.
      if (!toolUse) {
        console.log("[Verify] No tool call in response, continuing");
        // Add a user message to prompt the AI to use a tool
        messages.push({
          role: "user",
          content: "Please use one of the available tools to continue verification.",
        });
        continue;
      }

      // ---- Execute the tool ----
      // Run the chosen action in the browser and get the result text.
      console.log(`[Verify] Tool: ${toolUse.name}`, toolUse.input);

      const { text: toolResultText, done } = await executeTool(
        page,
        toolUse.name,
        toolUse.input as Record<string, unknown>,
        results,
        claims,
      );

      // Add the tool result to the conversation as a user message.
      // The tool_result type tells Claude this is the result of its tool call.
      // On the next iteration, we'll also add a new screenshot.
      messages.push({
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: toolUse.id, // Links this result to the specific tool call
            content: toolResultText, // What happened when we executed the action
          },
        ],
      });

      // If the action says we're done (all claims verified or agent called finish), stop
      if (done) break;
    }
  } catch (err: any) {
    // Something went wrong at the top level (browser launch, page navigation, etc.)
    console.error("[Verify] Verification error:", err.message);

    // Return partial results with an error message.
    // Any claims not yet verified become inconclusive.
    const verifiedClaims = new Set(results.map((r) => r.claim));
    for (const claim of claims) {
      if (!verifiedClaims.has(claim)) {
        results.push({
          claim,
          status: "inconclusive",
          evidence: `Verification interrupted: ${err.message}`,
        });
      }
    }

    return {
      verified: results,
      stepsUsed,
      totalTimeMs: Date.now() - startTime,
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
  const verifiedClaims = new Set(results.map((r) => r.claim));
  for (const claim of claims) {
    if (!verifiedClaims.has(claim)) {
      results.push({
        claim,
        status: "inconclusive",
        evidence: "Agent did not find enough evidence to verify or refute this claim",
      });
    }
  }

  console.log(`[Verify] Done: ${stepsUsed} steps, ${Date.now() - startTime}ms, ${results.length} claims checked`);

  return {
    verified: results,
    stepsUsed,
    totalTimeMs: Date.now() - startTime,
  };
}
