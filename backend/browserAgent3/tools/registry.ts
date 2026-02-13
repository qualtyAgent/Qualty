// ============================================
// tools/registry.ts — Tool definitions for the Investigator agent
// ============================================
// 11 general-purpose tools — no domain-specific skills.
// The Investigator figures out what to do on its own.

import Anthropic from "@anthropic-ai/sdk";

export const TOOLS: Anthropic.Messages.Tool[] = [
  // 1. click — click an element by its visible text
  {
    name: "click",
    description:
      "Click a button, link, or navigation item by its visible text. Partial matching — 'Swap' matches 'Swap Now'. Good for navigating to subpages or triggering features.",
    input_schema: {
      type: "object" as const,
      properties: {
        text: { type: "string", description: "The visible text of the element to click" },
      },
      required: ["text"],
    },
  },
  // 2. type_text — type into an input field
  {
    name: "type_text",
    description:
      "Type text into an input field. Identifies the field by placeholder text, label, or nearby visible text. Clears existing value first.",
    input_schema: {
      type: "object" as const,
      properties: {
        field: { type: "string", description: "Placeholder, label, or nearby text identifying the input" },
        text: { type: "string", description: "The text to type" },
      },
      required: ["field", "text"],
    },
  },
  // 3. scroll_down — scroll one viewport height
  {
    name: "scroll_down",
    description: "Scroll down one viewport height to see more content below the fold.",
    input_schema: { type: "object" as const, properties: {} },
  },
  // 4. goto_url — navigate to any URL
  {
    name: "goto_url",
    description:
      "Navigate to a specific URL. Use for deep links, API docs, generated URLs, or any page you want to inspect.",
    input_schema: {
      type: "object" as const,
      properties: {
        url: { type: "string", description: "Full URL (must start with http:// or https://)" },
      },
      required: ["url"],
    },
  },
  // 5. read_page_text — read visible text from the page
  {
    name: "read_page_text",
    description:
      "Read visible text from the page. Without 'near', returns full page text (truncated). With 'near', returns text from the container element matching that fragment.",
    input_schema: {
      type: "object" as const,
      properties: {
        near: { type: "string", description: "Optional: text fragment to scope the reading to" },
      },
      required: [],
    },
  },
  // 6. http_request — make HTTP GET/POST to any URL
  {
    name: "http_request",
    description:
      "Make an HTTP request to any public URL. Returns status code + response body (truncated to 8KB). Use for checking API endpoints, verifying URLs load, testing webhooks.",
    input_schema: {
      type: "object" as const,
      properties: {
        url: { type: "string", description: "The URL to fetch" },
        method: { type: "string", enum: ["GET", "POST", "HEAD"], description: "HTTP method (default: GET)" },
        body: { type: "string", description: "Request body for POST requests (JSON string)" },
      },
      required: ["url"],
    },
  },
  // 7. run_javascript — execute JS in the page context
  {
    name: "run_javascript",
    description:
      "Execute JavaScript in the page context. READ-ONLY by default — DOM inspection, localStorage reads, computed styles, checking route tables, inspecting JS bundles. For write operations (setting form values), provide write_reason. Never use for signing transactions or modifying credentials.",
    input_schema: {
      type: "object" as const,
      properties: {
        code: { type: "string", description: "JavaScript code to execute. Must return a value." },
        write_reason: { type: "string", description: "Required if the code modifies the page. Explain why." },
      },
      required: ["code"],
    },
  },
  // 8. open_tab — open a URL in a new tab, read content, auto-close
  {
    name: "open_tab",
    description:
      "Open a URL in a new browser tab, read its visible text content + title, then auto-close the tab. Useful for cross-referencing external resources, checking if generated URLs work, reading docs pages.",
    input_schema: {
      type: "object" as const,
      properties: {
        url: { type: "string", description: "URL to open in the new tab" },
      },
      required: ["url"],
    },
  },
  // 9. dismiss_overlay — dismiss cookie banners, modals, popups
  {
    name: "dismiss_overlay",
    description:
      "Dismiss cookie banners, modals, consent dialogs, or any overlay blocking the page. Call this proactively when you see overlays blocking your investigation.",
    input_schema: { type: "object" as const, properties: {} },
  },
  // 10. report_evidence — record structured evidence for the Judge
  {
    name: "report_evidence",
    description:
      "Record a piece of structured evidence about the claim. The Judge evaluates these to make the final verdict. Call this whenever you find something relevant — positive OR negative.",
    input_schema: {
      type: "object" as const,
      properties: {
        type: {
          type: "string",
          enum: ["ui", "api", "doc", "code", "negative"],
          description:
            "Evidence type: ui=visual feature, api=endpoint response, doc=documentation, code=inspected source code, negative=counter-evidence",
        },
        claim_fragment: { type: "string", description: "Which part of the claim this evidence addresses" },
        location: { type: "string", description: "URL + how to reproduce (click path or CSS selector)" },
        payload: {
          type: "string",
          description: "Exact data: status codes, text snippets, API responses — not paraphrasing",
        },
        strength: {
          type: "string",
          enum: ["strong", "medium", "weak"],
          description:
            "strong=working feature/real data/API success, medium=exists but not fully testable, weak=marketing text only",
        },
      },
      required: ["type", "claim_fragment", "location", "payload", "strength"],
    },
  },
  // 11. request_guidance — escalate to Opus Advisor
  {
    name: "request_guidance",
    description:
      "Escalate to an expert advisor (Opus) when you're stuck and have tried multiple approaches. Explain what you tried and why you're stuck. The advisor will suggest creative strategies.",
    input_schema: {
      type: "object" as const,
      properties: {
        tried: { type: "string", description: "What approaches you already tried" },
        stuck_reason: { type: "string", description: "Why you can't make progress" },
      },
      required: ["tried", "stuck_reason"],
    },
  },
];
