// ============================================
// tools/registry.ts — Tool definitions for the Investigator agent
// ============================================
// 12 general-purpose tools — no domain-specific skills.
// The Investigator figures out what to do on its own.
// Tools support ref-based element targeting via @eN IDs from the snapshot.

import Anthropic from '@anthropic-ai/sdk';

export const TOOLS: Anthropic.Messages.Tool[] = [
  // 1. click — click an element by ref (preferred), role+name, or visible text
  {
    name: 'click',
    description: `\
Click a button, link, tab, or other interactive element. PREFERRED: use "ref" from the aria snapshot \
(e.g., ref="@e3"). Alternatively, provide "role" + "text" for role-based targeting, or just "text" for partial text \
matching.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        ref: {
          type: 'string',
          description:
            'Element ref from the snapshot (e.g., "@e3"). Preferred over role+text — shortest and most precise.',
        },
        text: {
          type: 'string',
          description: 'The accessible name or visible text of the element to click (used if ref is not provided)',
        },
        role: {
          type: 'string',
          description: `\
Optional ARIA role from the snapshot (e.g., "button", "link", "tab"). Used with text for role-based targeting.`,
        },
      },
      required: [],
    },
  },
  // 2. type_text — type into an input field, targeted by ref (preferred), role, or field name
  {
    name: 'type_text',
    description: `\
Type text into an input field. PREFERRED: use "ref" from the aria snapshot (e.g., ref="@e4"). Alternatively, provide \
"role" + "field" or just "field" to identify by placeholder/label. Clears existing value first.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        ref: {
          type: 'string',
          description:
            'Element ref from the snapshot (e.g., "@e4"). Preferred over role+field — shortest and most precise.',
        },
        field: { type: 'string', description: 'Accessible name, placeholder, or label identifying the input' },
        text: { type: 'string', description: 'The text to type' },
        role: {
          type: 'string',
          description: `\
Optional ARIA role from the snapshot (e.g., "textbox", "searchbox", "spinbutton"). Used with field for role-based \
targeting.`,
        },
      },
      required: ['text'],
    },
  },
  // 3. scroll_down — scroll one viewport height
  {
    name: 'scroll_down',
    description: 'Scroll down one viewport height to see more content below the fold.',
    input_schema: { type: 'object' as const, properties: {} },
  },
  // 4. goto_url — navigate to any URL
  {
    name: 'goto_url',
    description:
      'Navigate to a specific URL. Use for deep links, API docs, generated URLs, or any page you want to inspect.',
    input_schema: {
      type: 'object' as const,
      properties: {
        url: { type: 'string', description: 'Full URL (must start with http:// or https://)' },
      },
      required: ['url'],
    },
  },
  // 5. read_page_text — read visible text from the page
  {
    name: 'read_page_text',
    description: `\
Read visible text from the page. Without 'near', returns full page text (truncated). With 'near', returns text from \
the container element matching that fragment.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        near: { type: 'string', description: 'Optional: text fragment to scope the reading to' },
      },
      required: [],
    },
  },
  // 6. http_request — make HTTP GET/POST to any URL
  {
    name: 'http_request',
    description: `\
Make an HTTP request to any public URL. Returns status code + response body (truncated to 8KB). Use for checking API \
endpoints, verifying URLs load, testing webhooks.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        url: { type: 'string', description: 'The URL to fetch' },
        method: { type: 'string', enum: ['GET', 'POST', 'HEAD'], description: 'HTTP method (default: GET)' },
        body: { type: 'string', description: 'Request body for POST requests (JSON string)' },
      },
      required: ['url'],
    },
  },
  // 7. run_javascript — execute JS in the page context
  {
    name: 'run_javascript',
    description: `\
Execute JavaScript in the page context. READ-ONLY by default — DOM inspection, localStorage reads, computed styles, \
checking route tables, inspecting JS bundles. For write operations (setting form values), provide write_reason. Never \
use for signing transactions or modifying credentials.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        code: { type: 'string', description: 'JavaScript code to execute. Must return a value.' },
        write_reason: { type: 'string', description: 'Required if the code modifies the page. Explain why.' },
      },
      required: ['code'],
    },
  },
  // 8. open_tab — open a URL in a new tab, read content, auto-close
  {
    name: 'open_tab',
    description: `\
Open a URL in a new browser tab, read its visible text content + title, then auto-close the tab. Useful for \
cross-referencing external resources, checking if generated URLs work, reading docs pages.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        url: { type: 'string', description: 'URL to open in the new tab' },
      },
      required: ['url'],
    },
  },
  // 9. dismiss_overlay — dismiss cookie banners, modals, popups
  {
    name: 'dismiss_overlay',
    description: `\
Dismiss cookie banners, modals, consent dialogs, or any overlay blocking the page. Call this proactively when you see \
overlays blocking your investigation.`,
    input_schema: { type: 'object' as const, properties: {} },
  },
  // 10. report_evidence — record structured evidence for the Judge
  // Includes a "stage" field to track activation progress:
  //   capability_detected → interaction_possible → execution_attempted → execution_succeeded / real_output_observed
  {
    name: 'report_evidence',
    description: `\
Record a piece of structured evidence about the claim. The Judge evaluates these to make the final verdict. Call this \
whenever you find something relevant — positive OR negative. You MUST set the stage field to indicate how far you got \
in activating the feature.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        type: {
          type: 'string',
          enum: ['ui', 'api', 'doc', 'code', 'negative'],
          description: `\
Evidence type: ui=visual feature, api=endpoint response, doc=documentation, code=inspected source code, \
negative=counter-evidence`,
        },
        stage: {
          type: 'string',
          enum: [
            'capability_detected',
            'interaction_possible',
            'execution_attempted',
            'execution_succeeded',
            'real_output_observed',
            'negative',
          ],
          description: `\
How far you progressed in activating this feature: capability_detected=found feature page/UI/endpoint, \
interaction_possible=can interact but haven't yet, execution_attempted=tried to use the feature, \
execution_succeeded=feature produced expected output, real_output_observed=saw real system output/data/state change, \
negative=counter-evidence`,
        },
        claim_fragment: { type: 'string', description: 'Which part of the claim this evidence addresses' },
        location: { type: 'string', description: 'URL + how to reproduce (click path or CSS selector)' },
        payload: {
          type: 'string',
          description: 'Exact data: status codes, text snippets, API responses — not paraphrasing',
        },
        strength: {
          type: 'string',
          enum: ['strong', 'medium', 'weak'],
          description: `\
strong=completed workflow with real output (form submitted + result received, API returned data, feature produced \
result), medium=feature page/UI exists but workflow not completed, weak=marketing text or nav link only`,
        },
      },
      required: ['type', 'claim_fragment', 'location', 'payload', 'strength'],
    },
  },
  // 11. request_guidance — escalate to Opus Advisor
  {
    name: 'request_guidance',
    description: `\
Escalate to an expert advisor (Opus) when you're stuck and have tried multiple approaches. Explain what you tried and \
why you're stuck. The advisor will suggest creative strategies.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        tried: { type: 'string', description: 'What approaches you already tried' },
        stuck_reason: { type: 'string', description: "Why you can't make progress" },
      },
      required: ['tried', 'stuck_reason'],
    },
  },
  // 12. snapshot_interactive — request a fresh full aria snapshot
  {
    name: 'snapshot_interactive',
    description: `\
Request a fresh aria snapshot of the current page with interactive element refs. Use when: (1) you suspect the page \
content changed without URL change (SPA tab switch, modal opened, filter applied), (2) a click/type failed and you \
need to see the current state, or (3) you need the full DOM tree instead of the compact ref list. The compact ref JSON \
is auto-included each step, so you only need this for a FULL snapshot refresh.`,
    input_schema: { type: 'object' as const, properties: {} },
  },
  // 13. fetch_token_address — fetch real Solana token addresses from external APIs
  {
    name: 'fetch_token_address',
    description: `\
Fetch a real Solana token address from an external source. Use when you need a contextually appropriate token \
address — e.g., a currently live-streaming token for a live-stream site, or a migrated token for a migration \
tracker. Returns mint address(es) with metadata. After fetching, use type_text to paste the address into the input.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        source: {
          type: 'string',
          enum: ['live_pump'],
          description: `\
Which token source to fetch from. live_pump = currently live-streaming token on pump.fun.`,
        },
        limit: {
          type: 'number',
          description: 'How many tokens to fetch (default: 1, max: 5). Use >1 if the site needs multiple inputs.',
        },
      },
      required: ['source'],
    },
  },
];
