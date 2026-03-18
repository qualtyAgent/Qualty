// ============================================
// tools/registry.ts — Tool definitions for the Investigator agent
// ============================================
// 27 tools — 18 general-purpose + 4 wallet tools + 3 email tools + 1 captcha declaration + 1 fill_form
// (connect_wallet, get_wallet_balance, swap_tokens, verify_transaction) + 1 budget declaration.
// (get_temp_email, get_email_otp, enter_otp) for email auth flows.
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
"role" + "field" or just "field" to identify by placeholder/label. Clears existing value first. \
Set submit=true to press Enter after typing — use for chat messages, search fields, and forms that submit on Enter.`,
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
        submit: {
          type: 'boolean',
          description:
            'Press Enter after typing to submit the input (chat messages, search boxes, forms). Default: false.',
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
use for signing transactions or modifying credentials. \
If you need return values, wrap your code in an IIFE: (() => { ...; return result; })(). \
Do not use top-level return statements.`,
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
  // 11. stop_investigation — agent signals it's done investigating
  {
    name: 'stop_investigation',
    description: `\
Signal that the investigation is complete and no further steps are needed. Call this when you have gathered sufficient \
evidence (positive or negative) and continuing would waste steps. You MUST call report_evidence BEFORE or alongside \
this tool so the Judge has evidence to work with.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        reason: {
          type: 'string',
          description:
            'Brief explanation of why the investigation is complete ' +
            '(e.g., "Terminal PURGED state confirmed with wallet connected, all buy buttons disabled")',
        },
      },
      required: ['reason'],
    },
  },
  // 13. snapshot_interactive — request a fresh full aria snapshot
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
  // 14. connect_wallet — click through the site's wallet sign-in flow
  {
    name: 'connect_wallet',
    description: `\
Connect the session wallet by clicking through the site's own sign-in UI. Pass the ref of the sign-in or \
connect button you see in the snapshot (e.g. ref="@e8"). The tool clicks that button, then auto-detects and \
clicks any Phantom wallet option that appears in a modal. For multi-step flows (e.g. "Sign in" → "Wallet" tab \
→ "Connect with Phantom"), call this tool once per step — it returns the updated snapshot so you can see the \
next button to click. If no ref is provided, the tool tries to auto-detect common "Connect Wallet" buttons. \
Idempotent — safe to call multiple times.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        ref: {
          type: 'string',
          description: 'Ref ID of the sign-in or connect button to click (e.g. "@e8"). Omit to auto-detect.',
        },
      },
    },
  },
  // 15. get_wallet_balance — check SOL and scanned token balance
  {
    name: 'get_wallet_balance',
    description: `\
Check the session wallet's SOL balance and whether it holds the scanned project's token. Use before/after \
transactions to verify balance changes, or to check if you have enough SOL for an interaction. Returns SOL balance \
and scanned token balance only (other tokens are ignored for safety).`,
    input_schema: { type: 'object' as const, properties: {} },
  },
  // 16. swap_tokens — acquire a specific token via Jupiter aggregator
  {
    name: 'swap_tokens',
    description: `\
Acquire a specific token by swapping SOL via Jupiter aggregator. Use when a site requires token holdings \
to access features (staking, governance, token-gated content). The swap executes server-side via Jupiter API, \
not through the browser. Pass the token mint address, or omit it to swap for the investigation's target token. \
Returns the swap result with transaction signature and amounts.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        mint: {
          type: 'string',
          description: 'Solana mint address of the token to acquire. Omit to use the scanned token.',
        },
        amount_sol: {
          type: 'number',
          description: 'Amount of SOL to swap (default: 0.005 SOL). Minimum 0.005 SOL.',
        },
      },
      required: [],
    },
  },
  // 17. verify_transaction — verify on-chain transaction outcome
  {
    name: 'verify_transaction',
    description: `\
Verify a transaction landed on-chain and check resulting state. Call this after swap_tokens or any \
on-chain interaction to confirm the transaction succeeded. Returns transaction status, before/after \
balances, and account existence checks. Use the results to report_evidence with on-chain proof.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        signature: {
          type: 'string',
          description: 'The Solana transaction signature (base58 string) to verify.',
        },
        expected_balance_direction: {
          type: 'string',
          enum: ['sol_decrease_token_increase', 'sol_increase_token_decrease', 'token_transfer', 'custom'],
          description: `\
Expected balance change pattern. sol_decrease_token_increase = typical swap (SOL spent, tokens received). \
sol_increase_token_decrease = sellback/unstake. token_transfer = token moved. custom = just check tx status.`,
        },
        check_accounts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              address: { type: 'string', description: 'Solana account address to check' },
              expected_owner: { type: 'string', description: 'Expected program owner (optional)' },
            },
            required: ['address'],
          },
          description: 'Optional accounts to check for existence and program ownership after the transaction.',
        },
      },
      required: ['signature'],
    },
  },
  // 18. upload_file — upload a test image to a file input element
  {
    name: 'upload_file',
    description: `\
Upload a generated test image (200x200px) to a file input on the page. Use when a form requires an image \
upload (token launches, profile pictures, NFT minting). The image is generated in memory — no file needed. \
PREFERRED: use "ref" from the aria snapshot to target the upload element. Alternatively, provide a CSS \
"selector". If neither is given, auto-detects the first <input type="file"> on the page. Also handles \
styled upload buttons that trigger a hidden file input via the filechooser event.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        ref: {
          type: 'string',
          description: 'Element ref from the snapshot (e.g., "@e5"). Can be a file input or a styled upload button.',
        },
        selector: {
          type: 'string',
          description: 'CSS selector for the file input or upload button (e.g., "input[type=file]", ".upload-btn").',
        },
        file_type: {
          type: 'string',
          enum: ['png', 'jpeg'],
          description: 'Image format to upload. Default: "png". Use "jpeg" if the site only accepts JPEG.',
        },
      },
      required: [],
    },
  },
  // 19. declare_external_platform — explicitly mark a claim as untestable because it
  // requires interaction with an external platform (Minecraft, Discord, Telegram, mobile app)
  // that the browser agent cannot access. Includes a premature-exit guard.
  {
    name: 'declare_external_platform',
    description: `\
Declare this claim untestable because the claimed feature lives on an external platform \
(e.g., Minecraft game server, Discord bot, Telegram bot, mobile app) that cannot be \
accessed through a web browser. Use ONLY after investigating — check for indirect web \
evidence first (third-party APIs, public dashboards, status pages). If indirect \
verification IS possible, use it instead. This tool immediately ends investigation for \
this claim. Requires at least 1 evidence artifact before use.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        platform: {
          type: 'string',
          description:
            'The external platform where the feature lives ' +
            '(e.g., "Minecraft game server", "Discord bot", "Telegram bot", "mobile app").',
        },
        reason: {
          type: 'string',
          description:
            'Your reasoning — explain what you found and why web-based verification is impossible for this claim.',
        },
      },
      required: ['platform', 'reason'],
    },
  },

  // 20. declare_credential_blocked — explicitly mark a claim as untestable because it
  // requires a third-party API key or credential (e.g., Helius API key, Alchemy key)
  // that the browser agent cannot provide. Includes a premature-exit guard.
  {
    name: 'declare_credential_blocked',
    description: `\
Declare this claim untestable because the feature requires a third-party API key or \
credential (e.g., Helius API key, Alchemy key, OpenAI key) that you cannot provide. \
Use when you see a required credential input field (password, API key textbox) that \
you have no way to fill. This tool immediately ends investigation for this claim. \
Requires at least 1 evidence artifact before use.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        provider: {
          type: 'string',
          description: 'The credential provider (e.g., "Helius", "Alchemy", "OpenAI").',
        },
        credential_type: {
          type: 'string',
          description: 'What kind of credential is needed (e.g., "API key", "secret key", "access token").',
        },
      },
      required: ['provider', 'credential_type'],
    },
  },

  // 21. wait — pause investigation to let async content finish rendering
  {
    name: 'wait',
    description: `\
Pause for a specified duration to let an async result arrive. ONLY use after you just \
triggered a specific action (form submit, API call, video play, transaction sign) and \
are waiting for its response. Do NOT use after navigation — pages render within the \
click/goto_url built-in wait. Do NOT call wait twice in a row if the first wait showed \
no change. Max 10 seconds per call, 25 seconds cumulative per claim.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        ms: {
          type: 'number',
          description: 'Duration to wait in milliseconds. Max 10000 (10 seconds).',
        },
      },
      required: ['ms'],
    },
  },

  // 22. declare_budget_limited — explicitly mark a claim as untestable because the
  // session wallet doesn't have enough SOL to complete the required on-chain operation.
  {
    name: 'declare_budget_limited',
    description: `\
Declare this claim untestable because the session wallet has insufficient SOL to \
complete the required on-chain operation (e.g., mint fee, staking deposit, liquidity \
provision). Use when you've confirmed the feature exists and requires a transaction \
that costs more SOL than the wallet has remaining — whether you discovered this from \
docs/UI text (proactive) or from a failed transaction (reactive). This is the ONLY \
correct tool for budget limitations — do NOT use report_evidence + stop_investigation \
instead. This tool immediately ends investigation for this claim. At least \
1 evidence artifact must exist when this tool runs — a report_evidence call \
earlier in the same step counts. Batch both in one response when possible.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        required_action: {
          type: 'string',
          description:
            'The on-chain action that requires more SOL than available ' +
            '(e.g., "Seed tier mint requires 0.1 SOL fee", "Staking deposit of 0.5 SOL").',
        },
        reason: {
          type: 'string',
          description:
            'Your reasoning — what you tried, how much SOL is needed vs. available, ' +
            'and why the feature cannot be verified without more funds.',
        },
      },
      required: ['required_action', 'reason'],
    },
  },

  // 23. declare_captcha_blocked — explicitly mark a claim as untestable because
  // an unpassable CAPTCHA (e.g. Cloudflare Turnstile) blocks the only auth path.
  {
    name: 'declare_captcha_blocked',
    description: `\
Declare this claim untestable because the feature is behind authentication and the \
login or registration flow is blocked by an unpassable CAPTCHA (e.g. Cloudflare Turnstile). \
Call this IMMEDIATELY when you see a CAPTCHA blocking auth — do not continue probing APIs \
or guessing URLs. This applies to ANY claim behind that auth wall, not just the one you \
were actively trying to register for. At least 1 evidence artifact must exist when this \
tool runs — a report_evidence call earlier in the same step counts.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        captcha_type: {
          type: 'string',
          description:
            'The type of CAPTCHA blocking access ' + '(e.g., "Cloudflare Turnstile", "reCAPTCHA v2", "hCaptcha").',
        },
        reason: {
          type: 'string',
          description:
            'Your reasoning — what auth flow is blocked, what feature is behind it, ' +
            'and why the CAPTCHA cannot be bypassed.',
        },
      },
      required: ['captcha_type', 'reason'],
    },
  },

  // 25. get_temp_email — get a temporary email address for sign-up forms
  {
    name: 'get_temp_email',
    description: `\
Get a temporary email address and password for filling sign-up or login forms. The email is real and can \
receive messages — use get_email_otp after submitting a form to retrieve any verification code. Each \
verification run has one shared inbox. No page interaction — just returns credentials.`,
    input_schema: { type: 'object' as const, properties: {} },
  },

  // 26. get_email_otp — retrieve a verification code from the temporary email inbox
  {
    name: 'get_email_otp',
    description: `\
Wait for and retrieve a verification code (OTP) or magic link from the temporary email inbox. Call this \
after submitting a sign-up or login form that sends a verification email. Polls the inbox for new messages \
and extracts numeric codes (4-8 digits) or verification URLs. Returns the code to enter in the form, or \
a magic link URL to navigate to.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        timeout_seconds: {
          type: 'number',
          description: 'How long to wait for the email (default: 30, min: 5, max: 60 seconds).',
        },
      },
      required: [],
    },
  },

  // 27. enter_otp — type an OTP code into verification inputs using keyboard events
  {
    name: 'enter_otp',
    description: `\
Type an OTP verification code into the page's input field(s). Automatically finds OTP inputs \
(single field or multiple digit boxes) and types each digit using keyboard events. Works with \
auto-advancing multi-box OTP forms and single-input forms. Call this after get_email_otp returns \
a numeric code. For magic link URLs, use goto_url instead.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        code: {
          type: 'string',
          description: 'The OTP code to enter (4-8 digits).',
        },
      },
      required: ['code'],
    },
  },

  // 28. fill_form — fill multiple input fields in one step (saves LLM round-trips on forms)
  {
    name: 'fill_form',
    description: `\
Fill multiple input fields in a single step. Use when a form has 2+ visible inputs (e.g., name + symbol + \
description). Each entry targets a field by ref (preferred) or label/placeholder text. Saves LLM calls \
compared to calling type_text once per field. Fields are filled sequentially; partial success is reported.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        fields: {
          type: 'array',
          description: 'Array of fields to fill. Each entry needs a value and a way to target the input.',
          items: {
            type: 'object',
            properties: {
              ref: {
                type: 'string',
                description: 'Element ref from the snapshot (e.g., "@e4"). Preferred — most precise.',
              },
              label: {
                type: 'string',
                description: 'Accessible name, placeholder, or label text (fallback when ref is unavailable).',
              },
              value: { type: 'string', description: 'The text to type into this field.' },
            },
            required: ['value'],
          },
        },
      },
      required: ['fields'],
    },
  },
];
