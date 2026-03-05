# Browser Agent Mechanics

A complete guide to how the browser agent verifies claims about Solana token websites.
Written for beginners — no prior knowledge assumed.

---

## Table of Contents

1. [The Big Picture](#1-the-big-picture)
2. [How Claims Are Created (Extraction)](#2-how-claims-are-created-extraction)
3. [Claim Classification: Lanes & Hints](#3-claim-classification-lanes--hints)
4. [The Verification Pipeline](#4-the-verification-pipeline)
5. [The Investigator (Evidence Gatherer)](#5-the-investigator-evidence-gatherer)
6. [Tools (What the Investigator Can Do)](#6-tools-what-the-investigator-can-do)
7. [Evidence System (How Proof Works)](#7-evidence-system-how-proof-works)
8. [The Judge (Verdict Maker)](#8-the-judge-verdict-maker)
9. [Verdict Overrides & Safety Nets](#9-verdict-overrides--safety-nets)
10. [Evidence Gates (Minimum Proof Requirements)](#10-evidence-gates-minimum-proof-requirements)
11. [Preconditions (Hard Blockers)](#11-preconditions-hard-blockers)
12. [Retry & Escalation to Opus](#12-retry--escalation-to-opus)
13. [Special Cases](#13-special-cases)
14. [Confidence Scores & Reason Codes](#14-confidence-scores--reason-codes)
15. [Best Verdicts (Historical Memory)](#15-best-verdicts-historical-memory)
16. [Configuration & Budgets](#16-configuration--budgets)
17. [Full Flow Diagram](#17-full-flow-diagram)
18. [Every Deterministic Verdict Path (Complete Reference)](#18-every-deterministic-verdict-path-complete-reference)

---

## 1. The Big Picture

The browser agent is an AI that **opens a real web browser** (Chromium via Playwright) and visits
token project websites to check if the features they claim to have actually work.

Think of it like a mystery shopper: it reads what a project claims on Twitter, then goes to
their website and tries to actually use those features.

### The Three Stages

```
Stage 1: Token metadata    (fetch token info from DexScreener)     <- runs first
Stage 2: Claim extraction  (read tweets, extract claims with AI)   <- runs second
Stage 3: Verification      (browser agent visits site, tests claims) <- this doc
```

Stages 1+2 happen synchronously (one after the other). Stage 3 is the browser agent — it runs
asynchronously as a background job.

### The Four Agents Inside Stage 3

The browser agent is actually **four AI agents** working together:

```
1. STRATEGIST   — Plans how to investigate (currently DISABLED to save cost)
2. INVESTIGATOR — The main worker. Opens pages, clicks buttons, fills forms, gathers evidence
3. JUDGE        — Reviews all evidence and decides: verified, larp, broken, etc.
4. OPUS ADVISOR — Senior consultant called when the Investigator gets stuck
```

The Investigator uses **Claude Sonnet** (fast, cheap).
The Opus Advisor uses **Claude Opus** (slow, expensive, smarter).
The Judge uses **Claude Sonnet** at temperature 0 (fully deterministic — same input = same output).

---

## 2. How Claims Are Created (Extraction)

Before the browser agent runs, the system extracts claims from the project's Twitter account.

### What Happens

1. Fetch the project's Twitter profile and recent tweets (via SocialData API)
2. Send everything to Claude with a detailed prompt
3. Claude returns up to **3 claims** — each with:
   - **claim**: A short label (max 12 words), e.g. "Live token swap interface"
   - **passCondition**: How to prove it works, e.g. "Pass if swap form returns a price quote"
   - **platform**: Where the feature lives (web, discord_bot, game_server, etc.)

### Extraction Rules

- **Only LIVE features** — skip "coming soon", "roadmap", "planned"
- **Max 3 claims** — ranked by importance (core product features first)
- **Must be concrete** — "Platform" or "Ecosystem" are too vague
- **Pass conditions must be falsifiable** — "Feature works" is too vague,
  "Swap form returns a price quote after entering amounts" is good

### Platform Types

The LLM classifies where each feature lives:

| Platform | Meaning |
|----------|---------|
| `web` | Feature accessible via web browser (default) |
| `game_server` | Minecraft, Roblox, Fortnite, etc. |
| `discord_bot` | Discord bot commands |
| `telegram_bot` | Telegram bot |
| `telegram_mini_app` | Telegram Mini App |
| `mobile_app` | iOS or Android app |
| `desktop_app` | Desktop application |

This matters because the browser agent can only test **web** features. Everything else gets
marked as `untestable` with reason code `EXTERNAL_PLATFORM`.

---

## 3. Claim Classification: Lanes & Hints

Before the browser agent starts investigating, each claim is **classified** into one or more
"lanes". Think of lanes as categories that tell the agent what kind of testing to do.

### The Six Lanes

| Lane | What It Means | Example Claim |
|------|---------------|---------------|
| `api` | HTTP endpoints, REST APIs, GraphQL | "Real-time price API" |
| `ui` | Interactive UI — forms, buttons, pages | "Token swap interface" |
| `realtime` | Live feeds, WebSocket, streaming data | "Live activity feed" |
| `wallet-connect` | Read-only wallet ops (connect, sign, view balance) | "Connect wallet to view portfolio" |
| `wallet-transact` | On-chain transactions (swap, stake, buy, sell) | "Buy tokens directly on site" |
| `external-platform` | Not on the web (Discord, Minecraft, etc.) | "Telegram trading bot" |

### How Classification Works

The classifier looks at the claim text + pass condition for **keywords**:

```
"Live token swap feed" -> found "live" (realtime) + "swap" (wallet-transact)
                       -> lanes: [realtime, ui, wallet-transact, wallet-connect]
```

#### Key Rules

1. **Multi-lane is normal** — a claim can have 2, 3, or even 4 lanes
2. **`wallet-transact` always adds `wallet-connect`** — you can't transact without connecting
3. **`realtime` always adds `ui`** — live feeds involve UI observation
4. **If nothing matches -> defaults to `ui`** — every claim gets at least one lane
5. **Classification is 100% deterministic** — same text = same lanes every time

### Why Lanes Matter

Lanes affect three things:

1. **Wallet funding**: If ANY claim has `wallet-transact` -> fund the wallet upfront (costs 0.1 SOL)
2. **Evidence requirements**: Each lane has minimum evidence thresholds (see [Evidence Gates](#10-evidence-gates-minimum-proof-requirements))
3. **Strategy context**: The Investigator knows what type of testing to prioritize

### Keyword Examples

Here are some keywords for each lane (not exhaustive):

- **API**: `api`, `endpoint`, `http`, `rest`, `graphql`, `rpc`, `webhook`, `json`
- **Realtime**: `realtime`, `live`, `stream`, `feed`, `websocket`, `sse`
- **UI**: `page`, `button`, `form`, `click`, `submit`, `generate`, `search`
- **Wallet Transact**: `swap`, `buy`, `stake`, `transfer`, `dex`, `liquidity`, `pool`, `mint`, `token-gated`
- **Wallet Connect**: `connect wallet`, `wallet`, `sign message`, `portfolio`
- **External Platform**: `minecraft`, `discord bot`, `telegram bot`, `mobile app`

> **Note**: "token" and "auth" are deliberately NOT API keywords because in crypto they
> usually mean "crypto token" and "wallet authentication" — not API auth tokens.

### Two-Layer External Platform Detection

External platform detection uses two layers:

1. **LLM platform field** (preferred): If the extraction LLM set `platform` to something
   other than `web`, the claim gets the `external-platform` lane automatically.
2. **Keyword fallback**: Scans claim text for platform keywords (minecraft, discord bot, etc.).
   This catches old claims that don't have the `platform` field.

Both layers are additive — even if the LLM said `platform=web`, keywords can still add
the `external-platform` lane.

---

## 4. The Verification Pipeline

Here's the full flow of what happens when Stage 3 (verification) runs:

### Step 1: Setup (Parallel)

Two things happen at the same time:

**Wallet Branch** (if needed):
- Generate a temporary wallet (Ed25519 keypair)
- Fund it with 0.1 SOL from the funder wallet
- Inject a fake Phantom wallet into the browser
- Take a balance snapshot (for drain detection later)

**Preflight Branch** (always):
- Open the project's website
- Extract tech signals (React? Vue? Next.js?)
- Find navigation links and footer links
- Probe common API paths (/api, /graphql, etc.)
- Detect auth hints (Cloudflare? Login form? Wallet-connect gate?)

### Step 2: Claim Pool (Parallel, Max 3 at a time)

Each claim gets its own browser tab and runs through:
1. Navigate to the website
2. Handle consent gates (terms & conditions checkboxes)
3. Run the Investigator loop (evidence gathering)
4. Call the Judge (verdict)
5. Maybe retry or escalate to Opus

Up to 3 claims run simultaneously (each in its own tab).

### Step 3: Post-Processing

After all claims finish:
- **Drain detection**: If the wallet was drained -> override ALL claims to `larp`
- **Learning updates**: Update DynamoDB scores for any learnings that were used
- **Cross-claim adjustments**: If claims share dependencies, propagate verdicts
- **Cost calculation**: Sum up all LLM token usage and compute USD cost

### Step 4: Cleanup (Fire-and-Forget)

Results are returned immediately. Cleanup runs in the background:
- Sell back any acquired tokens (via Jupiter)
- Reclaim remaining SOL to funder wallet (1 retry if it fails)
- Zero out private key bytes in memory

---

## 5. The Investigator (Evidence Gatherer)

The Investigator is the main workhorse. It's an AI (Claude Sonnet) that controls a real
browser to test claims.

### How the Loop Works

Each "step" in the loop:

1. **Check timeout** — if wall-clock time exceeded, stop
2. **Check for conclusive negative evidence** — if 2+ medium/strong negatives, stop early
3. **Take a DOM snapshot** — get an accessibility tree of the page (what's on screen)
4. **Call the LLM** — send the snapshot + evidence so far -> LLM responds with tool calls
5. **Execute tools** — click buttons, type text, make HTTP requests, etc.
6. **Track progress** — did we find new evidence? Did the URL change?
7. **Grant bonus steps** — if making progress, extend the budget

### Step Budget

- **Base steps**: 10 per claim
- **Bonus steps**: Up to 10 more if the agent is making progress
- **Max total**: 20 steps per claim
- **No-progress limit**: After 3 consecutive steps with no progress, stop

### DOM Snapshots (How the Agent "Sees" the Page)

The agent doesn't see pixels — it sees an **accessibility tree** (like a screen reader).
Each interactive element gets a **ref** like `@e0`, `@e1`, `@e2`:

```yaml
Page: Token Swap
URL: https://example.com/swap

- navigation "Main":
  - link "Swap" [ref=@e1]
  - link "Pool" [ref=@e2]
- heading "Swap" [level=1]
- button "Connect Wallet" [ref=@e3]
- textbox "Enter amount" [ref=@e4]
```

The agent can then say "click @e3" instead of describing the element in words.

**Three tiers of snapshots** (to save tokens/money):
1. **First visit**: Full YAML with all elements
2. **Same URL, content changed**: Interactive elements only (~60-70% smaller)
3. **Same URL, same content**: Tiny JSON list of refs (cheapest)

### Snapshot Optimizations

- **Max 4500 characters** — truncated with `[... truncated]` on newline boundaries
- **Mark collapsing** — typewriter animations that wrap each character in `<mark>` tags get
  collapsed into single text lines
- **Repetitive group collapsing** — 50 identical "upvote" buttons -> first 3 + summary + last 2
- **Hash for SPA detection** — content is hashed; if the hash changes (even on same URL),
  a fresh full snapshot is triggered

### Special Gates the Investigator Handles

#### Input Gates

A disabled button that needs a textbox filled first (e.g., "Generate" is grayed out until
you enter a token address). The agent:

1. **Detects the pattern**: disabled CTA + textbox present on a feature page
2. **Classifies the input**: What kind of value does it need?
   - `solana_address` -> if label mentions "token", "mint", "address", "contract"
   - `evm_address` -> if label mentions "0x", "ethereum", "eth"
   - `url` -> if label mentions "url", "link", "website"
   - `email` -> if label mentions "email", "@"
   - `numeric` -> if label mentions "amount", "number", "price"
   - `username` -> if label mentions "username", "handle", "name"
   - `search` -> if label mentions "search" (excluded from deterministic resolution — LLM generates queries)
   - `chat` -> if label mentions "chat", "message" (excluded from deterministic resolution — LLM generates messages)
   - `generic` -> fallback
3. **Tries to find a value from the page**: URL params, visible text, `__NEXT_DATA__`
4. **Falls back to safe defaults**:
   - Solana address -> Wrapped SOL (`So11111111111111111111111111111111111111112`)
   - EVM address -> `0x0000000000000000000000000000000000000000`
   - URL -> `https://example.com`
   - Email -> `test@example.com`
   - Numeric -> `1`
   - Username -> `test`
5. **If still stuck** -> escalates to Opus Input Unlock (3 tool calls max)

#### Consent Gates

Terms & conditions overlays with a checkbox. The agent:
1. Detects checkbox + disabled "Continue" button + terms text
2. Clicks the checkbox (using ref-based click, with JS fallback for custom toggles)
3. Clicks the now-enabled CTA button

#### Auth Gates

Login/signup walls. The agent:
1. Detects auth requirement (sign-in text, OAuth buttons, wallet-connect prompts)
2. Sets `authBlocked = true`
3. Stops investigation — claim becomes `untestable` with reason `AUTH_REQUIRED`

---

## 6. Tools (What the Investigator Can Do)

The Investigator has **21+ tools** available:

### Navigation & Interaction

| # | Tool | What It Does |
|---|------|-------------|
| 1 | `click` | Click an element by ref (@e3), role+text, or text |
| 2 | `type_text` | Type into a textbox, optionally press Enter |
| 3 | `scroll_down` | Scroll one viewport height |
| 4 | `goto_url` | Navigate to any URL |
| 5 | `read_page_text` | Read visible text on the page |
| 6 | `http_request` | Make an HTTP GET/POST/HEAD request to any URL |
| 7 | `run_javascript` | Execute JavaScript in the page |
| 8 | `open_tab` | Open URL in new tab, read it, auto-close |
| 9 | `dismiss_overlay` | Close cookie banners, modals, popups |
| 10 | `report_evidence` | Record a structured evidence artifact |

### Investigation Control

| # | Tool | What It Does |
|---|------|-------------|
| 11 | `request_guidance` | Escalate to Opus Advisor when stuck |
| 12 | `stop_investigation` | Signal "I'm done gathering evidence" |
| 13 | `snapshot_interactive` | Request a fresh DOM snapshot |

### Token Fetching

| # | Tool | What It Does |
|---|------|-------------|
| 14 | `fetch_token_address` | Get real Solana token addresses from pump.fun |

### Wallet Tools

| # | Tool | What It Does |
|---|------|-------------|
| 15 | `connect_wallet` | Trigger Phantom wallet connect flow |
| 16 | `get_wallet_balance` | Check SOL + token balances |
| 17 | `swap_tokens` | Buy tokens via Jupiter aggregator |
| 18 | `verify_transaction` | Verify an on-chain transaction |

### Other

| # | Tool | What It Does |
|---|------|-------------|
| 19 | `upload_file` | Upload a test image to a file input |
| 20 | `wait` | Pause for async content to load (max 10s per call, 25s total) |
| 21 | `declare_untestable` | Mark claim as untestable (external platform) |
| 22 | `fill_form` | Fill multiple textboxes at once |

### Automatic Evidence From Tools

Some tools automatically create evidence artifacts without the agent explicitly calling
`report_evidence`:

- **`http_request`** -> auto-records HTTP status codes (404, 500, 401, etc.)
- **`click` on action buttons** -> monitors console errors and network calls after click:
  - Network 2xx -> `execution_succeeded` (strong positive)
  - Network 4xx (validation/conflict) -> `execution_attempted` (medium)
  - Network 401/403 -> `interaction_possible` (medium, auth-blocked)
  - Network 404 -> negative (medium)
  - Network 429 -> `execution_attempted` (medium, rate-limited)
  - Network 5xx -> negative (medium, broken server)
  - Console errors -> negative (crash evidence)
  - No network activity at all -> negative (weak, suspicious)
- **`connect_wallet`** -> auto-records wallet connection evidence (medium strength):
  - If page content changed after connection -> `interaction_possible`
  - If page didn't change or still shows gate -> `execution_attempted`

### Post-Action Probes

When the agent clicks an "action button" (labels like "Set", "Copy", "Generate", "Create",
"Submit", "Connect", "Start"), extra checks happen automatically:

1. **Clipboard hook** — if the button looks like a "copy" button, a clipboard interceptor
   is injected before the click. After click, captured text is recorded as `real_output_observed`.
2. **Post-action probe** — after a 300ms delay: check for toast messages, URL changes,
   output URLs that appeared.
3. **Ambient monitor analysis** — console errors and network calls are analyzed (see above).

---

## 7. Evidence System (How Proof Works)

Evidence is the foundation of everything. Every verdict depends on what evidence was gathered.

### Evidence Artifacts

Each piece of evidence is a structured object:

```typescript
{
  type: 'ui' | 'api' | 'doc' | 'code' | 'negative',
  stage: 'capability_detected' | 'interaction_possible' | 'execution_attempted'
       | 'execution_succeeded' | 'real_output_observed' | 'negative',
  claim_fragment: "token swap interface",     // What part of the claim this proves
  location: "https://example.com/swap",       // Where it was found
  payload: "Swap returned price quote: 1.5 SOL", // Exact data observed
  strength: 'strong' | 'medium' | 'weak'
}
```

### Evidence Stages (The Activation Ladder)

This is the most important concept. Evidence stages represent **how far the agent got**
in testing a feature:

```
Stage 1: capability_detected    — "I found the feature page/UI/endpoint"
Stage 2: interaction_possible   — "I can interact with it (inputs visible, clickable)"
Stage 3: execution_attempted    — "I tried to use it (submitted form, called API)"
Stage 4: execution_succeeded    — "It worked! Got the expected response"
Stage 5: real_output_observed   — "I saw real system output (data, file, state change)"

Special: negative               — "Counter-evidence: feature is missing/broken"
```

**Think of it like trying a vending machine:**
1. `capability_detected` = "I found the vending machine"
2. `interaction_possible` = "It has buttons and a coin slot"
3. `execution_attempted` = "I put in money and pressed a button"
4. `execution_succeeded` = "I heard the mechanism activate"
5. `real_output_observed` = "A drink came out"

### Evidence Strength

- **`strong`** — Conclusive proof. Judge gives this heavy weight.
- **`medium`** — Moderate signal. Matters when aggregated with other evidence.
- **`weak`** — Minimal hint. Usually just "the page exists."

### Stage vs. Strength: Stage Wins

When the stage and strength conflict, **stage takes priority**. For example:
- `capability_detected` with `strong` strength = still just "found the page" (NOT verification)
- `execution_succeeded` with `medium` strength = feature worked (GOOD evidence)

### Activation State

The system tracks three boolean flags computed from all evidence:

```
hasCapability:          Did we find at least one stage >= capability_detected?
hasAttempt:             Did we find at least one stage >= execution_attempted?
hasSuccessOrRealOutput: Did we find at least one execution_succeeded or real_output_observed?
```

These three flags are the **foundation of the Judge's verdict rules**.

### Early Exit on Conclusive Negatives

If the evidence is overwhelmingly negative (2+ medium/strong negative artifacts AND zero
success/real_output evidence), the Investigator exits early to save money. No point calling
more LLM steps when the feature is clearly broken or fake.

---

## 8. The Judge (Verdict Maker)

After the Investigator finishes, the Judge reviews ALL evidence and renders a verdict.

### The Six Possible Verdicts

| Verdict | Meaning | When It's Used |
|---------|---------|----------------|
| `verified` | Feature works as claimed | All three activation flags are true + strong evidence |
| `broken` | Feature exists but doesn't work | Infrastructure exists (code deployed, API running) but execution fails |
| `larp` | Feature is fake | Doesn't exist, is a static placeholder, has no backend |
| `untestable` | Can't verify | Auth-gated, external platform, missing prerequisites |
| `site_not_functioning` | Whole site is down | DNS failure, server error, unreachable |
| `inconclusive` | Truly ambiguous | Rare — only when nothing else fits |

> **Note**: The Judge LLM can only output 4 of these: `verified`, `broken`, `larp`, `retry`.
> The other statuses (`untestable`, `site_not_functioning`, `inconclusive`) are set by
> deterministic code logic — never by the Judge directly.

### Hard Rules for `verified`

A claim is ONLY verified when **ALL THREE** conditions are met:

```
1. hasCapability = true        (found the feature)
2. hasAttempt = true           (tried to use it)
3. hasSuccessOrRealOutput = true (it worked, with STRONG evidence)
```

**Finding a page alone is NEVER enough for verified.**
The agent must actually try the feature and see it produce real output.

### How `broken` Differs From `larp`

- **`broken`**: The developers built something real, but it's not working right now.
  Examples: API returns 500 errors, swap form crashes, loading spinner never resolves,
  rate-limited (429), console errors during execution.
- **`larp`**: There's nothing there. The feature doesn't exist, or it's just a static
  mockup with no real backend. Examples: page returns 404, no interactive elements,
  "coming soon" placeholder, claim text found nowhere on site.

### How `retry` Works

On the **first** evaluation only, the Judge can say "retry" — meaning:
- "I see capability but the Investigator didn't try hard enough to test it"
- The Judge provides specific feedback (e.g., "try entering a token address and clicking Swap")
- **Feedback uses plain English**, NOT element refs (@e3) — because refs go stale after page changes
- The Investigator runs again with 5 more steps using that feedback
- On the second evaluation, the Judge MUST give a final answer (no more retries)

### The Judge's Detail Field

Every verdict includes a "detail" that adds nuance:

| Detail | Meaning |
|--------|---------|
| "fully functional" | End-to-end activated with expected output |
| "ui exists but untested" | Found feature page but never completed the workflow |
| "not found" | No trace of the feature anywhere |
| "coming soon" | Placeholder only, not built yet |
| "exists but broken" | Built and deployed, but failing right now |
| "exists but not as claimed" | Feature is real but the claim exaggerates it |
| "auth-gated" | Requires login, can't verify |
| "behind auth with evidence" | Gated, but API evidence (like 401 responses) confirms existence |

---

## 9. Verdict Overrides & Safety Nets

After the Judge gives its verdict, the system applies **deterministic overrides** — hard-coded
rules that catch mistakes the LLM might make. These are NOT AI decisions — they're pure
if/then logic.

### Override 1: No Execution Attempt

```
IF Judge said "verified" BUT nobody actually tried the feature (hasAttempt = false)
  -> Change to "untestable"
```

**Why**: You can't verify something works if you never tried it.

### Override 2: Auth-Gated Feature

```
IF Judge said "verified" BUT the page requires login (authBlocked = true)
  AND there's no strong evidence of it working:
    IF the agent at least tried -> "untestable" (feature might exist, can't prove it)
    IF the agent didn't try    -> "larp"
```

### Override 3: Expected Output Not Found

```
IF Judge said "verified" BUT the claim expects visible output (like "generates an image")
  AND no real_output_observed evidence exists:
    IF agent tried -> "broken" (feature exists but output missing)
    IF agent didn't try -> "untestable"
```

### Override 4: Stale UI

```
IF Judge said "verified" BUT the page has:
  - Zero input fields
  - Zero API calls
  -> "larp" (it's just static HTML with no functionality)
```

### Success Lock (Fast Verify)

Sometimes the evidence is SO strong that we skip the Judge entirely:

```
IF strong positive evidence (execution_succeeded or real_output_observed)
  AND zero medium/strong negative evidence
  AND (not a wallet-transact claim OR at least one UI attempt)
  -> Instant "verified" — no need to call the Judge
```

This saves money (one fewer LLM call) on obvious cases.

### Drain Override (Nuclear Option)

```
IF the wallet was drained (unauthorized SOL outflow detected)
  -> Override ALL claims to "larp" with 99% confidence
  -> The site is a confirmed drainer
```

This is the most powerful override — it overrides everything, for every claim, unconditionally.

### Data-Dependency Downgrade (Larp → Untestable)

After all other overrides, one more correction can fire:

```
IF verdict is "larp"
  AND the claim needs live data (marketplace, leaderboard, feed)
  AND the data source is NOT proven broken
  AND there's no concrete negative evidence (no console errors, 404s, etc.)
  → Downgrade from "larp" to "untestable"
```

**Why**: A marketplace with zero listings looks "fake" to the Judge, but the feature could
work once someone adds an item. Without proof the data pipeline is broken, untestable is
more accurate than larp.

### Precondition Downgrade (Any Non-Verified → Untestable)

Missing prerequisites (auth walls, CAPTCHA, missing data) can also override verdicts:

```
IF prerequisites are missing AND verdict is NOT verified
  AND verdict is NOT larp/broken with concrete negative evidence
  → Downgrade to "untestable" / MISSING_PRECONDITION
```

> **Complete reference**: For the full list of all 43 deterministic verdict paths — including
> all retry guardrails, error fallbacks, and post-all-claims adjustments — see
> [Section 18: Every Deterministic Verdict Path](#18-every-deterministic-verdict-path-complete-reference).

---

## 10. Evidence Gates (Minimum Proof Requirements)

Before calling the Judge, the system checks if the Investigator gathered **enough evidence**
for the claim's lane types. Think of these as "you must be this tall to ride" signs.

### Gate Rules by Lane

#### API Lane
Must have:
- At least 1 HTTP request attempt, AND
- At least 1 API-type evidence artifact

#### UI Lane
Must have:
- At least 1 UI execution attempt (clicked something, submitted a form)

#### Realtime Lane
Must have ANY ONE of:
- At least 10 seconds of observation time, OR
- At least 1 WebSocket connection probe, OR
- Realtime keywords in evidence payload (websocket, sse, stream, etc.), OR
- Strong realtime proof

### What Happens When Gates Fail

```
Gate fails -> verdict = "untestable", reasonCode = "INSUFFICIENT_EVIDENCE"
```

The claim is marked untestable — the agent didn't gather enough evidence to make any call.

### Exception 1: Strong Negative Evidence

If there's any **strong negative** evidence (the feature is definitively fake/broken),
the gate passes automatically — negative proof is always valid regardless of attempt counts.

### Exception 2: Data Source Proven Broken → Larp

If the evidence gate fails BUT the claim requires a live data source AND that data source
is confirmed broken (e.g., all API endpoints return 404), the verdict becomes `larp` instead
of `untestable`. The broken data pipeline IS the proof the feature doesn't work.

### Exception 3: Strong Positive Evidence → Defer to Judge

If the evidence gate fails BUT strong positive evidence exists (execution_succeeded or
real_output_observed), the system does NOT auto-mark as untestable. Instead, it lets the
Judge evaluate — the gate failure may be from a secondary lane while the primary lane
has conclusive proof.

---

## 11. Preconditions (Hard Blockers)

The precondition engine identifies **hard blockers** that make verification impossible,
regardless of how good the evidence is.

### Precondition Types

| Precondition | What It Means | Reason Code |
|--------------|---------------|-------------|
| Cloudflare/CAPTCHA | Security system blocked the agent | `ACCESS_BLOCKED` |
| Auth Required | Feature needs login/wallet the agent can't provide | `AUTH_REQUIRED` |
| API Auth (401/403) | API needs credentials | `AUTH_REQUIRED` |
| Missing Dataset | Feature needs live data that wasn't available | `MISSING_PRECONDITION` |

### How Preconditions Interact With Verdicts

If a precondition is detected AND the verdict is NOT `verified`:

```
verdict -> downgraded to "untestable"
reason -> MISSING_PRECONDITION
evidence text -> prepended with the precondition descriptions
```

**Exception — Well-Supported Negative Verdict**: If the verdict is `larp` or `broken`
AND the investigator gathered concrete medium+ negative evidence (console errors, 404s,
disabled buttons, rate limits), the precondition does NOT override — the verdict stands.
The negative evidence proves the feature is genuinely broken/fake, not just untestable
due to missing prerequisites.

> See [Section 18 Phase F1](#f1-precondition-downgrade) for the exact logic.

### Ingress Proof (Data Source Tracking)

For claims that depend on data (like "live activity feed" or "token leaderboard"), the system
tracks whether the **data source** is accessible:

```
producerPathFound:       true if actual source observed (200 OK API, WebSocket connected)
producerPathAttempted:   true if tried to reach source (HTTP probes)
producerPathBroken:      true if source confirmed dead (404, 500, disconnected)
producerPathBlockedByAuth: true if source needs credentials (401/403)
```

If the data source is broken (e.g., `/api/feed` returns 404), AND the claim requires data,
this feeds into the precondition engine as `MISSING_PRECONDITION`.

---

## 12. Retry & Escalation to Opus

When the Investigator gets stuck, there's a multi-level escalation system.

### Level 1: Judge Retry

```
Judge says "retry" -> Investigator gets 5 more steps with specific feedback
```

The Judge tells the Investigator exactly what to try (in plain English, not element refs
since those might be stale).

**Before retry runs**, 7 guardrails are checked. If ANY fires, the retry is SKIPPED:

| Guardrail | Condition | Forced Verdict |
|-----------|-----------|---------------|
| Stale UI | Page has no inputs/endpoints/tech | `larp` |
| Strong negative proof | Strong negative + no strong positive | `larp` |
| No feedback | Judge provided no retry instructions | `untestable` |
| Hard cost cap | $1.00 reached | `untestable` |
| Soft cost cap | $0.50 reached | `untestable` |
| Unexecutable feedback | Feedback isn't actionable | `untestable` |
| Claim timeout | Wall-clock time exceeded | `untestable` |

**After retry runs** (if guardrails passed):
- If new meaningful evidence was found -> Judge evaluates again (final answer, no more retries)
- If NO new evidence + strong negatives -> forced `larp`
- If NO new evidence + no negatives -> forced `untestable`
- If 2nd Judge STILL says "retry" -> forced `broken` (if attempt) or `larp` (if no attempt)

> See [Section 18 Phase E](#phase-e-retry-guardrails) for the complete list with code references.

### Level 2: Opus Advisor

If the Investigator is still stuck after retry:

```
IF soft cost cap not reached ($0.50)
  AND claim hasn't timed out
  AND enough wall-clock time remains (at least 75 seconds)
  -> Call Opus Advisor
```

Opus Advisor is like a senior consultant. It receives:
- The claim text
- All evidence gathered so far
- What the Investigator already tried
- The current URL

And it returns:
- **strategy**: What to try next
- **steps**: Specific actions to take
- **verdict_recommendation**: A direct verdict (if evidence is clear enough), or null
- **learnable**: Whether to save this as a learning for future claims
- **learning_summary**: Generic pattern description for the learning

If Opus provides a strategy (no direct verdict), the Investigator runs again with
5 bonus steps using Opus's guidance, then the Judge evaluates one final time.

### Level 3: Opus Input Unlock

A specialized mini-loop for input-gated flows (disabled button needs a value typed first):

```
Max 3 turns, hard cap of 3 tool calls total
Opus tries to:
  1. Find a value visible on the page (placeholders, examples, __NEXT_DATA__)
  2. Use safe defaults (Wrapped SOL, test@example.com, etc.)
  3. Type the value + click the button
  4. Stop immediately if anything unlocks (URL changed, button enabled, output appeared)
```

After completion (success or not), control returns to Sonnet Investigator.

### Cost Governance

Two caps prevent runaway spending:

| Cap | Amount | Effect |
|-----|--------|--------|
| **Soft cap** | $0.50 | Disables Opus escalation + retries |
| **Hard cap** | $1.00 | Stops ALL remaining claims immediately |

---

## 13. Special Cases

### External Platform Claims

When a claim is about a feature on Minecraft, Discord, Telegram, mobile app, etc.:

**Path 1 — Investigator explicitly declares untestable:**
1. Investigator calls `declare_untestable` with the platform name and reason
2. Guard check: must have at least 1 evidence artifact OR 2+ steps taken (prevents lazy exits)
3. Evidence recorded: "This feature lives on [platform], which Qualty can't access"
4. Investigation stops immediately
5. Verdict: `untestable`, reason: `EXTERNAL_PLATFORM`

**Path 2 — Safety net (automatic):**
1. Classifier detected `external-platform` lane BUT investigator never called `declare_untestable`
2. AND no `execution_succeeded` or `real_output_observed` evidence exists
3. System auto-marks as `untestable` with friendly message:
   "Qualty verifies claims by interacting with websites in a real browser. This claim describes
   a feature on [platform] — a platform Qualty cannot access or interact with."
4. If there IS success evidence -> let Judge evaluate normally (partially-web-testable feature)

### Platform Name Resolution

The system figures out the platform name using a 3-tier fallback:
1. Check claim's own text for platform keywords ("Minecraft", "Discord bot", etc.)
2. Check sibling claims in same run (cross-claim context)
3. Use the LLM-provided platform enum value (`game_server` -> "a game server")
4. Final fallback: "an external platform"

### Wallet-Dependent Claims (Degraded Mode)

If wallet funding fails:
- **ALL claims are wallet-only** -> abort entire scan (no useful work possible)
- **SOME claims are wallet-only** -> pre-resolve those as "wallet unavailable", run the rest
- **MIXED claims** (wallet + other lanes) -> run without wallet tools

There's also an **on-demand funding callback** — if the scan started in connect-only mode
(no wallet-transact claims detected) but discovers mid-scan that funding is actually needed,
it can trigger funding on the fly.

### Site Unreachable

If the website can't be loaded:
1. First attempt fails -> wait 1.5 seconds, retry once (12s timeout)
2. Second attempt also fails -> mark as `site_not_functioning`
3. HTTP 5xx on successful load -> also `site_not_functioning`
4. Navigation timeout on initial load (Fix #17) -> treated as hard-unreachable

### Stuck Loading (SPA Not Rendering)

If the site uses a JavaScript framework (React, Vue, etc.) but never renders:
1. Detect: SPA framework + max 2 interactive elements + loading text visible
2. Wait 4 seconds, re-check
3. Still stuck -> `broken`, reason: `SITE_LOAD_STALLED`

### Drain Detection

During investigation, if the agent detects unauthorized SOL leaving the wallet:
1. Compare current balance vs. initial snapshot
2. Tolerance: 0.005 SOL (for legitimate transaction fees)
3. If drained -> abort ALL claims -> ALL verdicts become `larp` at 99% confidence
4. Drain report includes amount and transaction details
5. SIWS phishing signals are also collected (domain mismatches in Sign-In-With-Solana)

### Cross-Claim Dependency Verdicts

After all claims are individually judged, the system looks for shared dependencies:

```
Example:
  Claim A: "Swap feature"      -> larp   (API /api/swap returned 404)
  Claim B: "Portfolio viewer"   -> untestable (needs data from same broken API)

  Since both depend on the same API and it's confirmed broken:
  -> Upgrade Claim B from "untestable" to "larp"
```

This only works for **conservative upgrades** (untestable -> larp). It never downgrades
verified claims or promotes larp to verified.

---

## 14. Confidence Scores & Reason Codes

### Confidence Scores

Every verdict comes with a confidence score from 0.0 to 1.0, computed from evidence:

| Verdict | Formula | Example |
|---------|---------|---------|
| `verified` | 0.45 + (strong x 0.12) + (medium x 0.04) | 2 strong + 1 medium = 0.45 + 0.24 + 0.04 = 0.73 |
| `broken` | 0.50 + (medium x 0.06) + (strong negatives x 0.10) | 2 medium + 1 strong neg = 0.50 + 0.12 + 0.10 = 0.72 |
| `larp` | 0.40 + (strong negatives x 0.18) + (medium x 0.03) | 2 strong neg + 1 medium = 0.40 + 0.36 + 0.03 = 0.79 |
| `untestable` | 0.35 + (medium x 0.04) | 2 medium = 0.35 + 0.08 = 0.43 |
| `site_not_functioning` | 0.65 + (medium x 0.03) | 1 medium = 0.65 + 0.03 = 0.68 |
| `inconclusive` | 0.20 (flat) | Always 0.20 |

- "strong" = count of all evidence artifacts with `strength: 'strong'`
- "medium" = count of all evidence artifacts with `strength: 'medium'`
- "strong negatives" = count of evidence with `type: 'negative'` AND `strength: 'strong'`
- All values are clamped to max 1.0

### Reason Codes

Machine-readable explanations for WHY a verdict was given:

| Code | Meaning | Typical Verdict |
|------|---------|----------------|
| `REAL_OUTPUT_OBSERVED` | Real output was observed | verified |
| `NEGATIVE_PROOF` | Strong evidence claim is false | larp |
| `MISSING_PRECONDITION` | Feature needs unavailable data/setup | untestable |
| `AUTH_REQUIRED` | Requires login Qualty can't provide | untestable |
| `ACCESS_BLOCKED` | Cloudflare/CAPTCHA blocked access | untestable |
| `RATE_LIMITED` | API rate limiting prevented testing | broken |
| `TIME_BUDGET_EXHAUSTED` | Ran out of investigation steps | untestable |
| `INSUFFICIENT_EVIDENCE` | Evidence gate failed | untestable |
| `WALLET_UNAVAILABLE` | Wallet funding failed | untestable |
| `SITE_LOAD_STALLED` | SPA never rendered | untestable |
| `EXTERNAL_PLATFORM` | Feature on Discord/Minecraft/etc. | untestable |
| `SYSTEM_ERROR` | Internal error | inconclusive |

### Reason Code Precedence

When multiple reasons apply, they're resolved in priority order:
1. `ACCESS_BLOCKED` (highest priority)
2. `AUTH_REQUIRED`
3. `MISSING_PRECONDITION`
4. Status-based (`REAL_OUTPUT_OBSERVED` for verified, `NEGATIVE_PROOF` for larp)
5. Fallback reason (whatever evidence suggests)

---

## 15. Best Verdicts (Historical Memory)

When returning results to the user, the system doesn't just use the latest run — it checks
ALL previous verification runs for the same token.

### The Rule

```
IF any previous run EVER returned "verified" for a claim -> show "verified"
Otherwise -> show the most recent run's verdict
```

### Why This Matters

Browser verification is inherently flaky — a site might be slow one time, or the agent might
click the wrong button. If a feature was PROVEN to work in a previous run, that proof should
stick even if a later run was inconclusive.

**Only `verified` is sticky.** All other verdicts (`larp`, `broken`, `untestable`, etc.)
always use the latest run. This is because:
- A previously working feature might have been removed (so old `verified` sticks as evidence it existed)
- But if it was ever verified, the project at least built it at some point

### How It Works in the Database

- `claims` table stores the extracted claim text (belongs to a Token)
- `claim_verdicts` table stores one verdict per claim per verification run
- `findBestVerdicts()` fetches ALL verdicts for a token, groups by claim ID,
  picks `verified` if it exists, otherwise most recent

---

## 16. Configuration & Budgets

### Step Budgets

| Setting | Value | Meaning |
|---------|-------|---------|
| `BASE_STEPS` | 10 | Starting steps per claim |
| `MAX_BONUS` | 10 | Max additional steps from progress bonuses |
| `BONUS_BATCH` | 2 | Steps granted per progress detection |
| `JUDGE_RETRY_STEPS` | 5 | Extra steps when Judge says "retry" |
| `OPUS_BONUS_STEPS` | 5 | Extra steps after Opus Advisor guidance |
| `NO_PROGRESS_LIMIT` | 3 | Steps with no progress before giving up |

### Timeouts

| Setting | Value | Meaning |
|---------|-------|---------|
| `CLAIM_TIMEOUT` | 2 minutes | Max wall-clock time per claim |
| `MIN_CLAIM_TIMEOUT` | 30 seconds | Minimum per-claim budget |
| `TOTAL_TIMEOUT` | 5 minutes | Max wall-clock time for entire run |
| `PAGE_LOAD_TIMEOUT` | 15 seconds | Max time to load a page |
| `STEP_TIMEOUT` | 30 seconds | Max time per Sonnet API call (45s for large pages) |
| `OPUS_TIMEOUT` | 60 seconds | Max time per Opus API call |
| `HTTP_TIMEOUT` | 10 seconds | Max time per HTTP request tool |

### Cost Caps

| Setting | Value | Effect |
|---------|-------|--------|
| `VERIFY_COST_SOFT_CAP_USD` | $0.50 | Disable Opus escalation + retries |
| `VERIFY_COST_HARD_CAP_USD` | $1.00 | Stop all remaining claims |

### Parallelism

| Setting | Value | Meaning |
|---------|-------|---------|
| `MAX_CLAIM_CONCURRENCY` | 3 | Max browser tabs running simultaneously |
| `LLM_MAX_INFLIGHT` | 3 | Max concurrent LLM API calls |
| `LLM_BASE_SPACING` | 300ms | Spacing between API dispatches |
| `LLM_MAX_JITTER` | 150ms | Random jitter to avoid rate limiting |
| `CLAIM_STAGGER_MS` | 200ms | Delay between launching each claim |

### Snapshot Limits

| Setting | Value | Meaning |
|---------|-------|---------|
| `MAX_ARIA_SNAPSHOT_CHARS` | 4500 | Truncate large page snapshots |
| `LARGE_SNAPSHOT_THRESHOLD` | 4000 | Extends step timeout to 45s |

### Wallet Configuration

| Setting | Value | Meaning |
|---------|-------|---------|
| Funding amount | 0.1 SOL | SOL transferred to session wallet |
| `SWAP_FLOOR_SOL` | 0.005 | Minimum swap amount |
| `SWAP_DEFAULT_SLIPPAGE_BPS` | 300 | 3% slippage for token acquisition |
| `SWAP_SELLBACK_SLIPPAGE_BPS` | 500 | 5% slippage for selling back |
| `DRAIN_TOLERANCE_LAMPORTS` | 5,000,000 | 0.005 SOL tolerance for fee detection |

### Feature Flags

| Flag | Default | What It Does |
|------|---------|-------------|
| `SKIP_STRATEGIST` | `true` | Skip the Strategist agent (saves ~$0.02 + 12s per claim) |
| `WALLET_ENABLED` | depends on env | Requires both `HELIUS_RPC_URL` + `FUNDER_PRIVATE_KEY` |
| `AUTH_ENABLED` | same as wallet | Enable auto-bypass of wallet-connect auth gates |

### LLM Models & Temperatures

| Agent | Model | Temperature | Purpose |
|-------|-------|-------------|---------|
| Strategist | Sonnet 4.6 | 0.15 | Planning (disabled) |
| Investigator | Sonnet 4.6 | 0.2 | Browser control + evidence gathering |
| Judge | Sonnet 4.6 | 0 | Deterministic verdict |
| Opus Advisor | Opus 4.6 | 0.2 | Creative problem-solving |
| Input Unlock | Opus 4.6 | 0 | Deterministic input resolution |

---

## 17. Full Flow Diagram

Here's the complete flow from start to finish:

```
USER PASTES TOKEN ADDRESS
        |
        v
[Stage 1] Fetch token metadata from DexScreener / pump.fun
        |
        v
[Stage 2] Fetch Twitter profile + tweets -> Claude extracts up to 3 claims
        |
        v
[Stage 3] Browser Agent starts
        |
        v
CLASSIFY each claim into lanes (api, ui, realtime, wallet-connect, wallet-transact, external-platform)
        |
        v
PARALLEL SETUP
  |                          |
  v                          v
WALLET                    PREFLIGHT
(fund if needed)          (visit site, detect tech/auth/nav)
  |                          |
  +----------+---------------+
             |
             v
  FOR EACH CLAIM (up to 3 in parallel):
        |
        v
  Navigate to website
        |
        v
  Handle consent gate? --yes--> Click checkbox + continue button
        |
        v
  Stuck loading? --yes--> Wait 4s, recheck --still stuck--> untestable (SITE_LOAD_STALLED)
        |
        v
  +-----------------------------+
  |   INVESTIGATOR LOOP         |
  |                             |
  |  For each step:             |
  |  1. Snapshot the page       |
  |  2. Ask Sonnet what to do   |
  |  3. Execute tools           |
  |  4. Record evidence         |
  |  5. Check for drain         |
  |  6. Track progress          |
  |                             |
  |  Exit when:                 |
  |  - Budget exhausted         |
  |  - Timeout reached          |
  |  - Evidence conclusive      |
  |  - Agent says "stop"        |
  |  - Drain detected           |
  +-----------------------------+
        |
        v
  EVIDENCE GATE CHECK
  (enough evidence for this lane type?)
        |
     no --> untestable (INSUFFICIENT_EVIDENCE)
        |
       yes
        |
        v
  PRECONDITION CHECK
  (any hard blockers? Cloudflare, auth, missing data?)
        |
     yes --> untestable (ACCESS_BLOCKED / AUTH_REQUIRED / MISSING_PRECONDITION)
        |
       no
        |
        v
  +-----------------------------+
  |   SUCCESS LOCK CHECK        |
  |                             |
  |  Strong positive proof      |
  |  + no negatives?            |
  |  -> instant "verified"      |
  +-----------------------------+
        |
     no (not locked)
        |
        v
  +-----------------------------+
  |       JUDGE                 |
  |                             |
  |  Reviews all evidence       |
  |  + activation state         |
  |  -> verdict + detail        |
  +-----------------------------+
        |
        v
  APPLY OVERRIDES
  (no execution? auth-gated? stale UI? expected output missing?)
        |
        v
  Judge said "retry"? --yes--> Investigator runs 5 more steps
        |                              |
        |                              v
        |                      Re-Judge (final answer)
        |                              |
        |                    Still stuck? --yes--> OPUS ADVISOR
        |                              |                |
        |                              |                v
        |                              |         Investigator + 5 steps
        |                              |                |
        |                              |                v
        |                              |         Final Judge
        |                              |
        +<-----------------------------+
        |
        v
  FINAL VERDICT for this claim
  (status + evidence + reasonCode + confidence)
        |
        v
  --- AFTER ALL CLAIMS FINISH ---
        |
        v
  DRAIN CHECK (any claim detected drain?)
        |
     yes --> Override ALL claims to "larp" (99% confidence)
        |
       no
        |
        v
  CROSS-CLAIM DEPENDENCY ADJUSTMENTS
  (untestable claims sharing broken resources -> upgrade to larp)
        |
        v
  COMPUTE COSTS + LOG RESULTS
        |
        v
  RETURN RESULTS TO USER
        |
        v
  (Background) CLEANUP: sell tokens, reclaim SOL, zero keys
```

---

## Glossary

| Term | Definition |
|------|-----------|
| **Lane** | Category of how to test a claim (api, ui, realtime, wallet, external-platform) |
| **Hint** | Keyword pattern used to classify claims into lanes |
| **Activation state** | Three booleans tracking how far evidence gathering progressed |
| **Evidence gate** | Minimum evidence requirement per lane before calling the Judge |
| **Precondition** | Hard blocker that makes verification impossible (auth, CAPTCHA, etc.) |
| **Success lock** | Fast-path that skips the Judge when evidence is overwhelming |
| **Drain detection** | Checking if the website stole SOL from the test wallet |
| **Best verdict** | Historical aggregation — "verified" sticks across runs |
| **Soft cap** | Cost threshold that disables expensive features (Opus, retries) |
| **Hard cap** | Cost threshold that stops the entire run |
| **Ref** | Short ID like @e3 that lets the agent target specific page elements |
| **Aria snapshot** | Accessibility tree representation of a web page |
| **Ingress proof** | Evidence about whether the data source for a feature is accessible |
| **Consent gate** | Terms & conditions overlay that needs a checkbox click |
| **Input gate** | Disabled button that needs a textbox filled first |
| **Auth gate** | Login/signup wall blocking access to features |
| **Deterministic** | Always produces the same output for the same input (no randomness) |
| **Fire-and-forget** | Cleanup that runs in the background after results are returned |
| **Degraded mode** | Running without wallet when funding fails |

---

## Key Files Reference

| File | What It Does |
|------|-------------|
| `orchestrator.ts` | Main pipeline — runs everything, applies overrides, returns results |
| `investigator.ts` | Evidence-gathering loop — controls the browser, calls tools |
| `agents.ts` | System prompts for all four agents + Judge parsing logic |
| `claimClassifier.ts` | Classifies claims into lanes using keywords |
| `evidenceGate.ts` | Minimum evidence checks per lane type |
| `preconditionEngine.ts` | Detects hard blockers (auth, CAPTCHA, missing data) |
| `ingressProof.ts` | Tracks whether the feature's data source is accessible |
| `types.ts` | All type definitions (evidence, activation, snapshots, etc.) |
| `config.ts` | All configuration constants (budgets, timeouts, caps, flags) |
| `tools/registry.ts` | Defines all 21+ tools available to the Investigator |
| `tools/executeTool.ts` | Central dispatcher — routes tool calls to handlers |
| `tools/declareUntestable.ts` | Tool for marking external-platform claims untestable |
| `tools/connectWallet.ts` | Wallet connection with auto-evidence emission |
| `utils/domSummary.ts` | Accessibility tree extraction with ref system |
| `utils/consentGate.ts` | Consent overlay detection and resolution |
| `dependencyVerdict.ts` | Cross-claim dependency-aware upgrades (untestable → larp) |
| `dataDependency.ts` | Classifies whether a claim needs a live data source |
| `costGovernor.ts` | Tracks LLM spending against soft/hard cost caps |
| `retryPolicy.ts` | Checks if Judge retry feedback is actionable |
| `adapters/` | Domain-specific adapters (hints, directives, required proof) |
| `wallet/` | Ephemeral wallet lifecycle (generate, fund, inject, reclaim, drain detection) |

---

## 18. Every Deterministic Verdict Path (Complete Reference)

This is the **master list** of every single code path that can set or change a verdict WITHOUT
asking the Judge LLM. These are all pure if/then logic — no AI involved.

Organized by **when they fire** in the pipeline timeline.

> **How to read this section**: Each numbered item is a separate deterministic path.
> `→` means "the verdict becomes". Code references point to the source file and line number.

---

### Phase A: Before ANY Claim Runs (Run-Level)

These fire once per scan, affecting all claims at once.

#### A1. Invalid URL Scheme
```
IF the website URL is not http:// or https://
  → ALL claims become "inconclusive" / SYSTEM_ERROR
  → Scan aborts immediately
```
*Source: `orchestrator.ts` verifyClaims(), URL validation block*

#### A2. Cloudflare Detected (Hoisted Preflight)
```
IF the preflight detects Cloudflare/CAPTCHA protection
  → ALL claims become "untestable" / ACCESS_BLOCKED
  → Scan aborts immediately
```
*Source: `orchestrator.ts` verifyClaims(), cachedPreflight.cloudflare check*

#### A3. Wallet Funding Failed — All Claims Wallet-Only
```
IF wallet funding was attempted but failed
  AND every single claim only has wallet sub-lanes (wallet-connect/wallet-transact)
  → ALL claims become "inconclusive" / WALLET_UNAVAILABLE
  → Scan aborts (no useful work possible without wallet)
```
*Source: `orchestrator.ts` verifyClaims(), degraded mode — walletOnlyIndices.length === claims.length*

#### A4. Wallet Funding Failed — Some Claims Wallet-Only
```
IF wallet funding was attempted but failed
  AND SOME claims (not all) only have wallet sub-lanes
  → Those wallet-only claims become "inconclusive" / WALLET_UNAVAILABLE
  → Other claims proceed normally (without wallet tools)
```
*Source: `orchestrator.ts` verifyClaims(), degraded mode — walletOnlyIndices loop*

---

### Phase B: Per-Claim Early Exits (Before Investigation)

These fire per claim, before the Investigator even starts.

#### B1. Site Unreachable (Persistent)
```
IF initial page.goto() fails with DNS error, connection refused, or timeout
  → Wait 1.5 seconds, retry once (12s timeout)
  IF retry also fails with same error type
    → "site_not_functioning" / ACCESS_BLOCKED (confidence 0.85)
  IF retry succeeds
    → Continue investigation normally (transient outage)
```
*Source: `orchestrator.ts` verifySingleClaim(), confirmPersistentUnreachable()*

#### B2. HTTP 5xx on Page Load (Persistent)
```
IF initial page.goto() returns HTTP 502, 503, etc. (server error)
  → Wait 1.5 seconds, retry once (12s timeout)
  IF retry also returns 5xx OR throws
    → "site_not_functioning" / ACCESS_BLOCKED (confidence 0.85)
  IF retry returns healthy response
    → Continue investigation normally
```
*Source: `orchestrator.ts` verifySingleClaim(), navStatus >= 500 check*

#### B3. Cloudflare (Per-Claim Preflight)
```
IF per-claim preflight detects Cloudflare
  → "untestable" / ACCESS_BLOCKED (confidence 0.9)
  → Precondition: "The site's security system (CAPTCHA) blocked Qualty from accessing it"
```
*Source: `orchestrator.ts` verifySingleClaim(), preflight.cloudflare check*

#### B4. Stuck Loading (SPA Not Rendering)
```
IF SPA framework detected (React, Vue, Vite tech signals)
  AND max 2 interactive elements rendered
  AND loading indicator text visible ("loading", "spinner", "please wait")
  → Wait 4 seconds, re-check
  IF still stuck (same conditions hold after recheck)
    → "broken" / SITE_LOAD_STALLED (confidence 0.75)
    → Strong negative evidence injected automatically
```
*Source: `orchestrator.ts` verifySingleClaim(), detectStuckLoading()*

#### B5. Stale UI Short-Circuit (Static Page Detection)
```
IF all of these are true:
  - Zero input fields on the page
  - No discovered API endpoints (preflight)
  - No JS framework detected (no tech signals)
  - No meaningful action buttons
  - Not dense navigation (6 or fewer nav links)
  - No auth hints
  - No observed API/WebSocket network activity (waited 700ms to check)
  → Investigation is SKIPPED entirely
  → Strong negative evidence injected: "Stale UI detected: no inputs, no meaningful
    action controls, sparse navigation, no endpoints/tech signals, no API/WebSocket activity"
  → Claim proceeds directly to Judge with only this evidence
```
*Source: `orchestrator.ts` verifySingleClaim(), isStaleUI block*

---

### Phase C: During/After Investigation (Pre-Judge)

These fire after the Investigator runs but before the Judge is called.

#### C1. Provider Overload (529 Error)
```
IF the Investigator's LLM call fails with 529/overloaded error
  → "untestable" / RATE_LIMITED
  → Evidence: "Verification is temporarily unavailable because our service provider is
    experiencing high demand. Please try again in a few minutes."
```
This can happen at ANY investigator phase: initial, post-Opus guidance, Judge retry,
or post-Opus auto-escalation. Each phase checks for overload independently.

*Source: `orchestrator.ts` maybeFinalizeProviderOverload()*

#### C2. External Platform — Investigator Declares
```
IF the Investigator called "declare_untestable" tool
  AND evidence contains artifact with claim_fragment starting with "external platform:"
  → "untestable" / EXTERNAL_PLATFORM (confidence 0.9)
  → Skips evidence gate, Judge, and all downstream processing
```
*Source: `orchestrator.ts` verifySingleClaim(), externalPlatformEvidence check*

#### C3. External Platform — Classifier Safety Net
```
IF claim has "external-platform" lane (from classifier)
  AND Investigator did NOT call declare_untestable
  AND no execution_succeeded or real_output_observed evidence
  → "untestable" / EXTERNAL_PLATFORM (confidence 0.85)
  → Friendly message: "This claim describes a feature on [platform name] —
    a platform Qualty cannot access or interact with."

BUT IF success evidence EXISTS
  → Let Judge evaluate normally (partially-web-testable feature)
```
*Source: `orchestrator.ts` verifySingleClaim(), external-platform safety net*

#### C4. Success Lock (Skips Judge Entirely)
```
IF strong positive evidence (execution_succeeded or real_output_observed)
  AND zero medium/strong negative evidence
  AND (not wallet-transact claim OR at least 1 UI execution attempt)
  → Instant "verified" / REAL_OUTPUT_OBSERVED
  → Judge is NOT called — saves one LLM call

Three guards that PREVENT the lock:
  1. Any medium+ negative evidence exists → let Judge weigh both sides
  2. wallet-transact claim with 0 UI attempts → WebSocket alone isn't proof of tx capability
  3. No strong positive evidence → nothing to lock
```
This is checked at two points: post-investigation and at the evidence-gate boundary.

*Source: `orchestrator.ts` tryFinalizeStrongPositiveLock()*

#### C5. Strong Negative Fast Path (Skip Judge)
```
IF strong negative evidence exists (stage=negative + strength=strong)
  AND no strong positive evidence
  AND data-dependency allows negative proof (dataset not required OR data source is proven broken)
  → "larp" / NEGATIVE_PROOF
  → Judge is NOT called
```
*Source: `orchestrator.ts` verifySingleClaim(), "Strong-negative fast path" block*

#### C6. Conclusive Negative Pattern (Skip Judge)
```
IF 3 or more medium/strong negative evidence artifacts
  AND no strong positive evidence
  AND data-dependency allows negative proof
  → "larp" / NEGATIVE_PROOF
  → Judge is NOT called
```
This is separate from C5 — it catches cases where no SINGLE artifact is "strong"
but the aggregate pattern of 3+ medium negatives is conclusive.

*Source: `orchestrator.ts` verifySingleClaim(), hasConclusiveNegativePattern() check*

#### C7. Hard Cost Cap Reached (Pre-Judge)
```
IF hard cost cap ($1.00) is reached
  AND no success/real_output evidence
  → "untestable" / TIME_BUDGET_EXHAUSTED
  → "Qualty ran out of its investigation budget before it could finish testing this feature."
```
*Source: `orchestrator.ts` verifySingleClaim(), hardCapReached() check*

#### C8. Evidence Gate Failed — Data Source Proven Broken → Larp
```
IF evidence gate is NOT met (not enough evidence for the claim's lanes)
  AND claim requires a live dataset (datasetDependency = "required")
  AND the data source is confirmed broken (producerPathBroken = true)
  AND negative proof is allowed (data-dependency check passes)
  AND no strong positive evidence
  → "larp" / NEGATIVE_PROOF
  → Evidence text comes from the broken data source signals
```
This is a special case WITHIN the evidence gate failure path. Normally, failing the
evidence gate → untestable. But if the data source is proven dead, the feature is
confirmed not working, so larp is more accurate than untestable.

*Source: `orchestrator.ts` verifySingleClaim(), producerPathBroken inside !gate.met block*

#### C9. Evidence Gate Failed — General Case → Untestable
```
IF evidence gate is NOT met
  AND NOT the special case above (C8)
  AND no strong positive evidence
  → "untestable" / INSUFFICIENT_EVIDENCE (or precondition-based reason)
  → Lane-specific detail messages:
    - UI lane unmet: "No interactive elements for this feature were found on the page."
    - API lane unmet: "No API endpoints for this feature were found or tested."
    - Realtime lane unmet: "No live data stream or real-time connection was detected."

BUT IF strong positive evidence EXISTS despite gate failure
  → Let Judge evaluate (gate failure may be from a secondary lane, primary lane has proof)
```
*Source: `orchestrator.ts` verifySingleClaim(), !gate.met && evidence.length === 0 block*

---

### Phase D: Post-Judge Overrides (in agents.ts)

These fire AFTER the Judge returns its verdict. They are safety nets that catch
mistakes the LLM might make.

#### D1. No Execution Attempt → Override "verified" to "untestable"
```
IF Judge said "verified"
  BUT hasAttempt = false (nobody tried the feature)
  → Override to "untestable"
  → Detail: "overridden — no execution attempt in evidence"
```
*Source: `agents.ts` callJudge(), Override 1*

#### D2. Auth-Gated Feature → Override "verified"
```
IF Judge said "verified"
  BUT authBlocked = true (feature needs login/wallet)
  AND hasSuccessOrRealOutput = false
  THEN:
    IF hasAttempt = true → "untestable" (tried but couldn't complete)
    IF hasAttempt = false → "larp" (never even tried)
```
*Source: `agents.ts` callJudge(), Override 2*

#### D3. Expected Output Not Captured → Override "verified"
```
IF Judge said "verified"
  BUT outputExpected = true (claim mentions "copy URL", "generate", "export", etc.)
  AND no real_output_observed evidence
  THEN:
    IF hasAttempt = true → "broken" (feature exists but output missing)
    IF hasAttempt = false → "untestable" (never tried)
```
*Source: `agents.ts` callJudge(), Override 3*

#### D4. Stale UI → Override "verified" to "larp"
```
IF Judge said "verified"
  BUT page has zero input fields AND zero observed API calls
  → Override to "larp"
  → Detail: "overridden — stale ui only"
```
*Source: `agents.ts` callJudge(), Override 4*

---

### Phase E: Retry Guardrails

When the Judge says "retry", these guardrails determine whether a retry actually happens
or the verdict is forced immediately.

#### E1. Stale UI + Retry → Forced Larp
```
IF Judge said "retry"
  AND page was detected as stale UI (no inputs, no endpoints, no tech, etc.)
  → Forced "larp" (no point retrying a static page — there's nothing to do)
```
*Source: `orchestrator.ts` verifySingleClaim(), isStaleUI && retry check*

#### E2. Strong Negative Proof + Retry → Forced Larp
```
IF Judge said "retry"
  AND strong negative evidence exists
  AND no strong positive evidence
  → Forced "larp" / NEGATIVE_PROOF
  → "Strong negative proof already gathered; retry skipped."
```
*Source: `orchestrator.ts` verifySingleClaim(), retry guardrail — strongNegativeProof check*

#### E3. No Feedback + Retry → Forced Untestable
```
IF Judge said "retry"
  BUT provided no feedback text (empty or missing)
  → Forced "untestable" / INSUFFICIENT_EVIDENCE
  → "Qualty couldn't determine a clear next step for testing this feature."
```
*Source: `orchestrator.ts` verifySingleClaim(), !finalVerdict.feedback check*

#### E4. Hard Cost Cap + Retry → Forced Untestable
```
IF Judge said "retry"
  BUT hard cost cap ($1.00) has been reached
  → Forced "untestable" / TIME_BUDGET_EXHAUSTED
  → "Qualty ran out of its investigation budget before it could re-test this feature."
```
*Source: `orchestrator.ts` verifySingleClaim(), hardCapReached() in retry*

#### E5. Soft Cost Cap + Retry → Forced Untestable
```
IF Judge said "retry"
  BUT soft cost cap ($0.50) has been reached
  → Forced "untestable" / INSUFFICIENT_EVIDENCE
  → "Qualty ran out of its investigation budget before it could re-test this feature."
```
*Source: `orchestrator.ts` verifySingleClaim(), softCapReached() in retry*

#### E6. Unexecutable Feedback + Retry → Forced Untestable
```
IF Judge said "retry" with feedback
  BUT feedback is not actionable (fails isExecutableJudgeFeedback check)
  OR feedback has no expected evidence delta (fails hasExpectedEvidenceDelta check)
  → Forced "untestable" / INSUFFICIENT_EVIDENCE
  → "Qualty couldn't determine a clear next step for testing this feature."
```
*Source: `orchestrator.ts` verifySingleClaim(), !canExecuteRetry || !hasDeltaPlan check*

#### E7. Claim Timeout + Retry → Forced Untestable
```
IF Judge said "retry" with good feedback
  BUT claim has already timed out (wall-clock time exceeded)
  → Forced "untestable" / TIME_BUDGET_EXHAUSTED
  → "Qualty ran out of time to test this feature."
```
*Source: `orchestrator.ts` verifySingleClaim(), claimTimedOut || retryRemainingMs <= 0*

#### E8. No Evidence Delta After Retry
```
IF retry investigation ran but gathered NO new medium/strong evidence
  THEN:
    IF strong negative evidence exists → Forced "larp" / NEGATIVE_PROOF
      → "Retry gathered no new evidence; existing negative proof is conclusive."
    ELSE → Forced "untestable" / INSUFFICIENT_EVIDENCE
      → "Retry gathered no new medium/strong evidence."
```
*Source: `orchestrator.ts` verifySingleClaim(), !hasMeaningfulDelta check*

#### E9. Double Retry (2nd Judge Also Says "retry")
```
IF retry investigation found new evidence → 2nd Judge called with isRetry=true
  AND 2nd Judge STILL says "retry" (not allowed on second evaluation)
  THEN (in agents.ts — fires first):
    IF hasAttempt = true → Forced "broken" (feature exists but inconclusive after retry)
    IF hasAttempt = false → Forced "larp" (nothing tried, nothing found)

  THEN (in orchestrator.ts — safety net, rarely fires):
    → Forced "untestable" / INSUFFICIENT_EVIDENCE
    → "Qualty couldn't gather enough evidence after multiple investigation attempts."
```
*Source: `agents.ts` callJudge() isRetry block, `orchestrator.ts` finalVerdict.status === 'retry' safety net*

---

### Phase F: Post-Verdict Corrections (finalizeClaim)

These apply to EVERY claim just before the verdict is finalized.

#### F1. Precondition Downgrade
```
IF preconditions are missing (auth wall, missing data, etc.)
  AND status is NOT "verified"
  AND status is NOT (larp or broken WITH concrete medium+ negative evidence)
  → Downgrade to "untestable"
  → Reason code changes to MISSING_PRECONDITION
  → Evidence text includes the precondition descriptions

EXCEPTION: If larp/broken AND hasMediumOrStrongNegativeEvidence = true
  → Verdict is preserved (the negative evidence is about the feature itself, not the blocker)
```
*Source: `orchestrator.ts` finalizeClaim(), preconditionsMissing block*

#### F2. Budget Rejection Evidence Surfacing
```
IF status is "untestable"
  AND evidence contains a swap_tokens budget rejection artifact
  → Evidence text replaced with the budget artifact's payload
  → Reason code set to MISSING_PRECONDITION
  → User sees WHY the claim couldn't be tested (funding limit, not a bug)
```
*Source: `orchestrator.ts` finalizeClaim(), budgetArtifact check*

#### F3. Data-Dependency Downgrade (Larp → Untestable)
```
IF Judge (or forced verdict) says "larp"
  AND claim requires a live dataset (datasetDependency = "required")
  AND data source is NOT proven broken (producerPathBroken = false)
  AND no medium/strong negative evidence exists
  → Downgrade to "untestable"
  → Evidence appended: "This feature may work with real data, but Qualty couldn't
    confirm whether the underlying system is broken or just empty."
```
**Why**: A marketplace with zero listings might look "fake" to the Judge, but the feature
could work once someone lists an item. Without proof the data pipeline is broken, we can't
be sure — so untestable is more accurate than larp.

**Exception**: If medium+ negative evidence exists (console errors, disabled buttons, 404s),
the larp verdict stands — the issue is the feature itself, not missing data.

*Source: `orchestrator.ts` verifySingleClaim(), data-dependency downgrade block*

---

### Phase G: Post-All-Claims (Run-Level)

These fire after ALL claims have been individually judged.

#### G1. Drain Override (Nuclear Option)
```
IF any claim's investigation detected a wallet drain
  → Override ALL claims to "larp" / NEGATIVE_PROOF (confidence 0.99)
  → Evidence: "Wallet drained: X.XXXXXX SOL unauthorized outflow detected.
    This site is a confirmed drainer."
```
This is the most powerful override. It doesn't matter what the individual verdicts were —
if the site stole money from the test wallet, everything becomes larp.

*Source: `orchestrator.ts` verifyClaims(), isDrainer check*

#### G2. Cross-Claim Dependency Upgrade (Untestable → Larp)
```
IF a claim is "untestable" with reason INSUFFICIENT_EVIDENCE or MISSING_PRECONDITION
  AND claim requires a live data source (datasetDependency = "required")
  AND claim has local medium+ negative evidence
  AND claim does NOT have strong positive evidence
  AND claim's required resource keys overlap with blocked keys from ANOTHER claim
    that already concluded "larp" / NEGATIVE_PROOF
  → Upgrade to "larp" / NEGATIVE_PROOF (confidence >= 0.78)
```
**What are "resource keys"?** URLs, API paths, and protocol hints extracted from evidence.
For example, if claim A proved `/api/swap` returns 404 and claim B also depends on
`/api/swap` → claim B gets upgraded from untestable to larp.

Only applies to **conservative upgrades** (untestable → larp). Never downgrades verified
claims or changes larp to something else.

*Source: `dependencyVerdict.ts` applyDependencyAwareVerdicts()*

#### G3. Feature Flag Mapping (Untestable → Inconclusive)
```
IF verdict is "untestable"
  AND VERIFY_ENABLE_UNTESTABLE feature flag is false
  → Map to "inconclusive" (user-facing status)
```
This is a product-level flag. When disabled, all "untestable" verdicts are shown to users
as "inconclusive" instead. The internal logic still uses "untestable" everywhere.

*Source: `orchestrator.ts` mapStatusForFlags() / mapClaimForFlags()*

---

### Phase H: Error Fallbacks

These fire when something unexpected goes wrong during verification.

#### H1. Site Goes Offline Mid-Investigation
```
IF an unhandled network error occurs during a claim
  AND it's a hard-unreachable error (DNS, connection refused, etc.)
  → Retry once to check if persistent
  IF persistent → "site_not_functioning" / ACCESS_BLOCKED (confidence 0.85)
  IF transient → "site_not_functioning" / ACCESS_BLOCKED (confidence 0.65)
```
*Source: `orchestrator.ts` verifySingleClaim(), catch block — isHardUnreachableSiteError*

#### H2. Provider Overload in Error Path
```
IF an unhandled error occurs during a claim
  AND the error message matches 529/overloaded pattern
  → "untestable" / RATE_LIMITED
  → Same user message as C1
```
*Source: `orchestrator.ts` verifySingleClaim(), catch block — isProviderOverloadMessage*

#### H3. Generic Unhandled Error
```
IF an unhandled error occurs during a claim
  AND it's not a network error or provider overload
  → "inconclusive" / SYSTEM_ERROR (confidence 0.15)
  → "Something went wrong while testing this feature."
```
*Source: `orchestrator.ts` verifySingleClaim(), catch block — final fallback*

#### H4. Pool Error (Claim Pipeline Threw)
```
IF a claim's pipeline throws an error that escapes verifySingleClaim
  → IF hard-unreachable error → "site_not_functioning" / ACCESS_BLOCKED (confidence 0.65)
  → ELSE → "inconclusive" / SYSTEM_ERROR or RATE_LIMITED (confidence 0.15)
```
*Source: `orchestrator.ts` verifyClaims(), pool result processing — !poolResult.ok*

#### H5. Top-Level Fatal Error
```
IF a fatal error occurs before/during pool execution (browser crash, preflight failure)
  → ALL unresolved claims → "inconclusive" / SYSTEM_ERROR (confidence 0.10)
  → IF hard-unreachable → "site_not_functioning" / ACCESS_BLOCKED instead
```
*Source: `orchestrator.ts` verifyClaims(), top-level catch block*

#### H6. Defensive Hole-Filling
```
IF after all processing, any claim still has no result (should never happen)
  → "inconclusive" / SYSTEM_ERROR (confidence 0.10)
  → "Verification interrupted before claim result was produced"
```
*Source: `orchestrator.ts` verifyClaims(), post-finally defensive loop*

---

### Summary: Verdict Decision Timeline

Here's a simplified timeline of when each type of verdict can be set:

```
SCAN START
  |
  ├─ A1-A4: Run-level aborts (invalid URL, Cloudflare, wallet failure)
  |
  FOR EACH CLAIM:
  |
  ├─ B1-B5: Pre-investigation exits (site down, stuck loading, stale UI)
  |
  ├─ INVESTIGATION RUNS
  |
  ├─ C1-C9: Post-investigation / pre-Judge exits
  |   (provider overload, external platform, success lock,
  |    strong negatives, cost caps, evidence gate failures)
  |
  ├─ JUDGE EVALUATES
  |
  ├─ D1-D4: Post-Judge overrides
  |   (no attempt, auth-gated, missing output, stale UI)
  |
  ├─ E1-E9: Retry guardrails
  |   (cost caps, timeouts, no feedback, no delta, double retry)
  |
  ├─ F1-F3: Post-verdict corrections
  |   (precondition downgrade, budget surfacing, data-dependency downgrade)
  |
  ALL CLAIMS DONE
  |
  ├─ G1-G3: Run-level adjustments
  |   (drain override, cross-claim dependency, feature flag mapping)
  |
  ├─ H1-H6: Error fallbacks (at any point)
  |
  RETURN RESULTS
```

**Total: 43 deterministic verdict paths** — none of which involve the Judge LLM.
