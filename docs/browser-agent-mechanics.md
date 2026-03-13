# Browser Agent Mechanics — Plain English Reference

> A non-technical guide to how the browser agent's internal systems work, how they connect, and every override that can change the final result.

---

## Table of Contents

1. [Lanes — How We Categorize Claims](#1-lanes--how-we-categorize-claims)
2. [How Lanes Influence the Investigation](#2-how-lanes-influence-the-investigation)
3. [Adapters — Specialized Playbooks](#3-adapters--specialized-playbooks)
4. [Evidence Reporting — How Findings Get Recorded](#4-evidence-reporting--how-findings-get-recorded)
5. [How It All Ties Together](#5-how-it-all-ties-together)
6. [All Overrides That Change the Final Result](#6-all-overrides-that-change-the-final-result)

---

## 1. Lanes — How We Categorize Claims

When a claim comes in (like "the site has a working swap feature"), the first thing we do is label it with one or more **lanes** — categories that tell the system what kind of feature this claim is about. We do this by scanning the claim text for keywords. No AI is involved here — it's pure pattern matching.

| Lane                  | Triggers on                                                                                                        | What it means                                                   |
| --------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| **API**               | "API," "endpoint," "JSON," "HTTP," "bearer," "oauth," "REST," "GraphQL"                                            | The feature involves a backend server                           |
| **Realtime**          | "live," "stream," "feed," "WebSocket," "subscribe," "timeline"                                                     | The feature involves live-updating data                         |
| **UI**                | "button," "form," "click," "page," "search," "submit," "modal"                                                     | The feature involves interactive page elements                  |
| **Wallet-connect**    | "wallet," "portfolio," "sign message," "token balance"                                                             | Needs a crypto wallet connected (read-only)                     |
| **Wallet-transact**   | "swap," "stake," "mint," "deposit," "withdraw," "liquidity," "launch," "launchpad," "deploy token," "create token" | Needs an actual on-chain transaction (costs money)              |
| **External-platform** | "Discord," "Telegram," "mobile app," "Minecraft," claims about non-web platforms                                   | Feature lives outside the browser — typically marked untestable |

> [!CAUTION]
> **FIX NEEDED — `wallet-transact` keywords miss token-gated claims that require token acquisition.**
> Claims like "Token-gated AI briefing chat interface" (pass condition: "wallet holding 50K+ VISION tokens unlocks AI chat") get classified as `wallet-connect` only — none of the `wallet-transact` keywords appear. But testing this claim requires swapping SOL for tokens, which is an on-chain transaction needing a funded wallet. The classifier can't infer the chain: token-gated → need tokens → need to swap → need SOL.
>
> **Fix:** Add patterns to `wallet-transact` triggers for token-gating language: "token-gated", "holding.*tokens", "need.*tokens", "unlock" (in wallet context). See `claimClassifier.ts`. This ensures the wallet gets funded upfront for claims that will need token acquisition.

> [!CAUTION]
> **FIX NEEDED — `swap_tokens` doesn't call `fundOnDemand`, so swaps fail silently on unfunded wallets.**
> The `fundOnDemand` callback exists in `WalletToolContext` and is wired up in the orchestrator (line 2745), but `swap_tokens` (`swapTokens.ts`) never calls it. When a connect-only session (unfunded) tries to swap, it passes the `!walletContext.session` guard (session exists, just unfunded), goes straight to Jupiter with 0 SOL, and Jupiter's simulation fails: "Simulation failed: [object Object]".
>
> **Fix:** `swap_tokens` should call `await walletContext.fundOnDemand?.(vlog)` before attempting the Jupiter swap when `!walletContext.session.funded`. Safety limits are already in place: funding is capped at 0.1 SOL (`FUNDING_AMOUNT_LAMPORTS`), spending budget enforced server-side and browser-side, single-execution guard prevents double-funding. This is the runtime safety net for edge cases where the classifier misses a transact-lane claim — the investigator discovers it needs funds mid-scan and can self-fund.

> [!CAUTION]
> **FIX NEEDED — Budget-rejected swaps produce generic untestable text, losing all investigation context.**
> When a token-gated feature requires more tokens than the 0.1 SOL session budget can buy, `swap_tokens` returns "Swap rejected: would exceed session spending budget" — but this is just a tool result text, not evidence. The investigator runs out of steps or gets stopped by no-progress, the claim falls through to `finalizeClaim`, and the final verdict is untestable with generic text: "Untestable in beta environment: required prerequisite(s) unavailable." The user has no idea a real token gate exists or why we couldn't test it.
>
> **Fix (two parts):**
> 1. **`swap_tokens` on budget rejection** — auto-emit a `weak` / `negative` / `execution_attempted` evidence artifact with the budget context (e.g. "Token gate requires 50K VISION tokens. Wallet budget (0.1 SOL) insufficient to acquire required amount."). Weak negative because it's not proof the feature is fake — it's proof we can't afford to test it.
> 2. **`finalizeClaim` text** — when the evidence array contains a budget-limit artifact, use it in the untestable text instead of the generic "required prerequisite(s) unavailable." The user should see something like: "Untestable: token gate requires holding tokens that cost more than Qualty is allowed to spend per run (0.1 SOL)."

> [!CAUTION]
> **FIX NEEDED — `swap_tokens` reports raw token units instead of human-readable amounts, LLM misinterprets by orders of magnitude.**
> `swap_tokens` (`swapTokens.ts:165,175`) returns `result.outputAmount` which comes from `quoteData.outAmount` — the raw Jupiter quote amount in the token's smallest unit (no decimal adjustment). For a 6-decimal SPL token, Jupiter returns `608688431464` and swap_tokens tells the LLM "608688431464 tokens". The LLM interprets this as 608 billion tokens and writes it into evidence as such.
>
> Meanwhile, `get_wallet_balance` (line 120) correctly uses `uiAmountString` which is decimal-aware ("608688.43"), and `verify_transaction` (line 148) also uses `uiAmountString`. So the tools disagree on the same number by 6 orders of magnitude.
>
> **Observed in prod:** solsiege.com C3 — "Token withdrawal to wallet". Investigator swapped 0.09 SOL for $SIEGE tokens. `swap_tokens` reported "608,688,431,464 tokens" (raw units). The actual human-readable amount was ~608,688 tokens (~608K). The withdrawal threshold was 1,000,000 tokens. The Judge saw "swapped 608 billion tokens but button still locked" and called it `broken` — a site bug where tokens don't register. The reality was "swapped 608K tokens, need 1M" — an insufficient-budget situation, not a broken feature. Correct verdict should have been closer to `untestable` (can't afford enough tokens to test).
>
> **Fix:** In `swapTokens.ts`, fetch the output token's decimals from the Jupiter quote response (`quoteData.outputMint` metadata or a separate `getTokenInfo` call) and divide `outAmount` by `10^decimals` before returning. The result text should show the human-readable amount: "Swap succeeded: 0.0900 SOL -> 608,688.43 SIEGE tokens." This makes `swap_tokens` consistent with `get_wallet_balance` and `verify_transaction`, and prevents the LLM from writing evidence with wrong numbers.
>
> **Edge case — decimals lookup failure:** If the RPC call to fetch token decimals fails (network error, unknown mint), fall back to returning the raw amount with an explicit "(raw units, decimals unknown)" label rather than crashing. The LLM can still reason about the number knowing it's raw, instead of silently misinterpreting it as a human-readable amount.

> [!CAUTION]
> **FIX NEEDED — `sellBackTokens` and `get_wallet_balance` hardcode the standard Token Program, miss tokens on any other program (Token-2022, future programs).**
>
> Three places hardcode `TOKEN_PROGRAM_ADDRESS = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'` as the `programId` filter for `getTokenAccountsByOwner`. Any token on a different program (Token-2022, or any future standard) returns zero results:
>
> 1. **`sellBackTokens()`** (`wallet-swap.ts:64`) — returns 0 accounts → "No SPL token accounts found" → tokens stranded in ephemeral wallet
> 2. **`get_wallet_balance`** (`getWalletBalance.ts:32`) — reports "0.00 (not held)" for tokens the wallet actually holds
> 3. **Initial balance snapshot** (orchestrator) — shows `0 token accounts` even if non-standard-program accounts exist
>
> `verify_transaction` is NOT affected — it reads `preTokenBalances`/`postTokenBalances` from the transaction metadata, which includes all program types.
>
> **Observed in prod:** solsiege.com — `swap_tokens` swapped 0.09 SOL → 608K $SIEGE tokens (`JBxEqfH8...pump`) via Jupiter. Jupiter created the ATA under Token-2022. At cleanup, `sellBackTokens` queried with the standard program → 0 results → "No SPL token accounts found — nothing to sell back" → completed in 62ms (instant early return). SOL was reclaimed but $SIEGE tokens remain permanently stranded. Value at risk per run: the full swap amount (0.09 SOL here).
>
> **Fix — program-agnostic approach (no hardcoded program addresses):**
>
> `getTokenAccountsByOwner` accepts two filter types: `{ programId }` (all accounts under a program) or `{ mint }` (account for a specific mint, regardless of program). The `{ mint }` filter is fully universal — works with any token standard, present or future.
>
> - **`get_wallet_balance`:** Switch from `{ programId }` to `{ mint: address(scannedTokenAddress) }` for the scanned token specifically. For showing all holdings (e.g. after multiple swaps for different tokens), also iterate the `acquiredMints` set and query each mint — same approach as `sellBackTokens`. This covers both "check the specific token I care about" and "show me everything I hold."
> - **`sellBackTokens`:** The discovery problem — we don't know which mints the wallet holds, and there's no "give me everything" RPC option. Fix: **track acquired mints during the session.** `swap_tokens` already knows the `outputMint` for every successful swap. Add a `Set<string>` (e.g. `acquiredMints`) on `WalletSession`. Each successful `swap_tokens` call adds its `outputMint` to the set. At cleanup, iterate the set and query each mint with `{ mint }` filter, then sell back via Jupiter in parallel (same `Promise.allSettled` pattern). Works for 1 mint or 10 — fully program-agnostic, no hardcoded addresses. Tokens received outside `swap_tokens` (unsolicited airdrops, staking rewards) are intentionally ignored — same dust protection philosophy as `get_wallet_balance`.

> [!CAUTION]
> **FIX NEEDED — Parallel claims can double-spend the wallet budget due to check-then-spend race.**
>
> `walletContext` is a single shared object (`orchestrator.ts:2658`) passed to ALL concurrent claims via the pool (`orchestrator.ts:2967`). The `backendSpentLamports` field is a plain mutable number on this shared object. In `swap_tokens` (`swapTokens.ts:112-161`), the budget flow is:
>
> ```
> 1. READ   backendSpentLamports              (line 113)
> 2. CHECK  backendSpentLamports + amount > budget?  (line 113)
> 3. AWAIT  executeJupiterSwap()              (line 139 — yields to event loop)
> 4. WRITE  backendSpentLamports += amount     (line 161)
> ```
>
> The `await` at step 3 yields control. Between the budget check (step 2) and the spend update (step 4), another concurrent claim's `swap_tokens` call can execute its own check against the same stale `backendSpentLamports` value. Both pass the check, both execute the swap, and the total spend exceeds the budget by up to 2x the swap amount.
>
> **Example:** Budget = 0.1 SOL, `backendSpentLamports = 0`. Claim A checks: `0 + 0.09 SOL ≤ 0.1 SOL` ✅ → starts Jupiter swap. While Claim A's swap is in flight (~2-5s), Claim B checks: `0 + 0.09 SOL ≤ 0.1 SOL` ✅ (still reading 0 because A hasn't written yet) → starts its own swap. Both succeed. Total spent: 0.18 SOL on a 0.1 SOL budget.
>
> **Fix — optimistic reservation (no mutex needed):**
>
> Move the `backendSpentLamports` increment BEFORE the `await executeJupiterSwap()` call — reserve the budget optimistically, then release on failure:
>
> ```
> 1. READ+CHECK  backendSpentLamports + amount > budget?
> 2. RESERVE     backendSpentLamports += amount          (synchronous — no yield between check and write)
> 3. AWAIT       executeJupiterSwap()
> 4. ON FAILURE  backendSpentLamports -= amount          (release reservation)
> ```
>
> Because steps 1-2 are synchronous (no `await` between them), the JavaScript event loop cannot interleave another claim's budget check between the read and the write. The second claim reads the already-reserved value and correctly fails the budget check. On swap failure, the reservation is released so the budget isn't permanently consumed.
>
> This is simpler than a mutex and leverages Node.js's single-threaded execution guarantee: synchronous code between two `await` points is atomic. The key insight is that the race condition only exists because the current code puts an `await` between the check and the write.

**Key rules:**
- A claim can have **multiple lanes**. "Click the swap button to exchange tokens" gets both UI and wallet-transact.
- If nothing matches, the claim defaults to **UI**.
- Realtime always adds UI too (you observe realtime data through the UI).
- Wallet-transact always adds wallet-connect too (you need to connect before you can transact).

---

## 2. How Lanes Influence the Investigation

Lanes control two things downstream: the evidence gate and the wallet skip logic.

### The Evidence Gate

A minimum quality bar that must be met before the Judge AI can make a decision. Each lane has its own minimum:

| Lane         | Minimum required                                                                                                      |
| ------------ | --------------------------------------------------------------------------------------------------------------------- |
| **API**      | At least 1 HTTP request was made AND at least 1 API-related evidence artifact exists                                  |
| **UI**       | At least 1 UI interaction was attempted (click, type) AND at least 1 execution-related artifact exists                |
| **Realtime** | At least 10 seconds of observation time OR at least 1 WebSocket/connection probe OR a realtime signal in the evidence |
| **Wallet**   | No gate (wallet lanes are not checked by the evidence gate)                                                           |

> **FIXED — Realtime evidence gate now uses OR logic.**
> The realtime gate passes if the investigator did **any** of: (1) observed for >= 10s, (2) made >= 1 connection probe, (3) found a realtime signal in evidence. Meeting one condition is enough.

> [!CAUTION]
> **FIX NEEDED — `connect_wallet` auto-evidence is too strong, causes false `verified` via success-lock.**
> The `connect_wallet` tool (in `connectWallet.ts:435-446`) auto-generates `execution_succeeded` / `strong` evidence when the page changes after wallet connection. This is the **only** tool that auto-generates evidence strong enough to trigger success-lock on its own. All other auto-evidence paths cap at `medium` / `execution_attempted`.
>
> Combined with the wallet lane having **no evidence gate**, this means: connect wallet → page changes → success-lock fires → claim auto-verified → Judge skipped. The actual feature behind the gate (e.g. an AI chat requiring 50K tokens) is never tested.
>
> **Observed in prod:** Claim "Token-gated AI briefing chat interface" (pass condition: wallet holding 50K+ VISION tokens unlocks AI chat). The investigator connected a wallet with 0 tokens, opened the chat, typed a question, saw the AI typing... but success-lock had already fired from the wallet connection alone. Final evidence summary: "Wallet connected successfully. Page content changed after connection." — ignoring all the deeper investigation.
>
> **Fix:** Downgrade `connect_wallet` auto-evidence to `medium` / `interaction_possible`. Connecting a wallet is a prerequisite step (like navigating to a page), not proof that any feature works. This prevents success-lock from firing on wallet connection alone and forces the claim through the Judge, who can evaluate the full evidence including the investigator's actual feature-testing work. The `wallet-connect` lane itself is fine — it correctly skips funding and enables auth gate bypass.

> [!CAUTION]
> **FIX NEEDED — `connect_wallet` fails on sites using the standard Solana wallet-adapter modal.**
>
> The `connect_wallet` tool (`connectWallet.ts`) has three bugs that prevent it from connecting on sites using `@solana/wallet-adapter` — the standard wallet connection library used by most Solana dApps. The tool either fails silently or connects at the provider level without the app knowing, leaving the UI still gated.
>
> **Bug 1: Connect button regex too narrow (line 305-309)**
> The regex matches `connect wallet`, `^connect$`, `connect with phantom`, `sign in with phantom`. Real sites use variations it misses:
> - "◎ Connect" (solrefund.fun) — emoji prefix breaks `^connect$`
> - "Select Wallet" (molt.id) — completely different text, common wallet-adapter default
> - Other prefixed/decorated button labels
>
> **Bug 2: Wallet option click uses Playwright locators on bare DOM elements (line 318-322)**
> This is the **core bug**. The flow is split across two systems:
> 1. `FIND_WALLET_OPTION_JS` runs in-browser JS → correctly finds "Phantom Detected" via DOM query ✅
> 2. `clickByPattern()` tries to click it via Playwright locators (`getByRole('button')`, `getByRole('link')`, `getByText()`) ❌
>
> Wallet-adapter modal options are typically `<li>` or `<div>` elements, not buttons or links. Playwright's role-based locators can't target them. `getByText` fails because the text is split across child elements (icon + "Phantom" + "Detected" badge). The find succeeds but the click fails every time.
>
> **Bug 3: JS fallback bypasses wallet-adapter's React state (line 337-348)**
> When the UI click path fails, the tool falls back to calling `window.solana.connect()` directly. This works at the provider level — our mock reports `isConnected=true`. But the wallet-adapter library (`@solana/wallet-adapter-react`) manages its own state via React context. It never sees the connection happen, so the app UI still shows "Connect Wallet" / "Select Wallet". The event rebroadcast (line 351) tries to fix this by emitting `connect`/`accountChanged` events, but wallet-adapter doesn't listen to raw provider events after initialization — it manages state internally.
>
> **Observed in prod:**
> - **solrefund.fun** — "◎ Connect" button not matched by regex. Wallet-adapter modal opened but Phantom option click failed via Playwright locators. JS fallback connected provider but app stayed gated. Both claims → `broken`.
> - **molt.id** — "Select Wallet" button not matched by regex. Same modal click failure. Same JS fallback bypass. All 3 claims burned ~40-60s each (out of 120s budget) fighting wallet connection. The LLM investigator eventually figured out the manual path (click "Select Wallet" → click "Phantom Detected") but only after ~15 failed `connect_wallet` calls across all claims. Opus Input Unlock was escalated 7 times ($1.06 / 46% of total run cost) partly due to wallet connection failures.
>
> **Fix (all in `connectWallet.ts`):**
>
> 1. **Broaden connect button regex** — add `select\s*wallet` and handle emoji/symbol prefixes. Also update `FIND_CONNECT_BUTTON_JS` (line 86-106) to match:
>    ```
>    select\s*wallet|◎\s*connect
>    ```
>
> 2. **Find AND click wallet option in a single `page.evaluate()`** — replace the split find-then-clickByPattern flow (lines 317-327) with one JS snippet that does both:
>    ```js
>    const CLICK_WALLET_OPTION_JS = `
>    (() => {
>      const re = /phantom|browser\\s*wallet|injected|detected/i;
>      const els = document.querySelectorAll(
>        'button, [role="button"], li, div, span, [data-testid*="wallet"], [class*="wallet"]'
>      );
>      for (const el of els) {
>        const text = (el.textContent || '').trim();
>        if (text && re.test(text)) {
>          el.click();
>          return { clicked: true, text: text.slice(0, 80) };
>        }
>      }
>      return { clicked: false, text: null };
>    })()`;
>    ```
>    This bypasses Playwright's locator system entirely — the browser clicks the DOM element directly regardless of its tag or ARIA role.
>
>    **Edge case — wallet option priority:** The snippet clicks the first matching element. If the modal lists Solflare above Phantom, we'd click Solflare → try to connect a real extension (not our mock) → fail. The regex should prioritize Phantom specifically: first pass matches `/phantom|detected/i`, second pass falls back to the broader `/browser\s*wallet|injected|solflare/i`. This ensures we always click our mock's wallet option first.
>
> 3. **Don't fall back to direct `window.solana.connect()` when the adapter modal is open** — if `FIND_WALLET_OPTION_JS` found wallet options, the adapter modal is showing. Use the JS click approach (fix #2) instead of the direct provider connect. Let the adapter handle the connection through its own flow: adapter detects Phantom → calls our mock's `connect()` internally → adapter updates React state → site UI reflects connected. Only use the direct JS connect as a last resort when no adapter modal is detected at all.

If a claim has multiple lanes (say API + UI), **both** gates must be met. The idea is: don't let the Judge decide if we didn't even try the right kind of investigation.

**Exception:** If the Investigator already found strong negative proof ("this is definitely fake"), the gate is automatically satisfied — we already know enough.

**When the gate is not met:** The system proceeds directly to verdict handling — it checks for strong positive locks, negative fast paths, cost cap, or finalizes as untestable. The Investigator is expected to gather sufficient evidence during its normal investigation; there are no automated backup probes.

### Wallet Skip Logic

If funding the test wallet fails and a claim is wallet-transact only, that claim is immediately marked **inconclusive** — we can't test it without money. Wallet-connect claims can still proceed (they don't need funds).

---

## 3. Adapters — Specialized Playbooks

Adapters are like cheat sheets for common patterns. When a claim matches an adapter's keywords, that adapter injects extra guidance into the investigation. Think of them as "if it looks like this kind of site, here's how to investigate it."

### The Four Adapters

**Launchpad adapter** (confidence: 0.85 — highest priority)
- **Triggers on:** "launch," "deploy token," "create token," "mint token," "launchpad"
- **What it does:** Forces the Investigator to attempt the full token launch flow — fill in token details, click launch, capture the transaction, and verify it landed on-chain. Tells the Judge: "don't say verified unless you see on-chain transaction confirmation."
- **Why it exists:** Token launchpads are a common larp target. A "Launch" button that does nothing is easy to fake, so we require actual blockchain proof.

**Realtime feed adapter** (confidence: 0.75)
- **Triggers on:** "live," "stream," "feed," "activity," "timeline," "realtime"
- **What it does:** Forces the Investigator to observe the feed over time — take two snapshots separated by a wait period and confirm data actually changed. Also checks for active WebSocket connections. Tells the Judge: "don't say verified unless you see evidence of data changing over time."
- **Why it exists:** Static data styled to look like a live feed is a common larp pattern. A single screenshot can't distinguish real-time data from a fake list.

> [!CAUTION]
> **FIX NEEDED — Realtime adapter too strict on change detection.**
> The adapter currently requires visible data changes between two snapshots to consider a feed "live." But a legitimate low-activity feed may not produce new data during a short observation window — resulting in `untestable` for a real feature.
>
> **Fix:** Don't force change detection as the only path. Use a two-tier approach:
> 1. **Snapshot diff** — if data visibly changed between snapshots → verified (strong proof, current behavior)
> 2. **WS/SSE fallback** — if no diff detected, check whether WebSocket or SSE connections are actively receiving frames/messages. Active frames mean the server is pushing data and the feed is real, just quiet. → verified (sufficient proof)
>
> Only fail if neither tier passes (no diff AND no active WS/SSE frames).

**Token-auth API adapter** (confidence: 0.70)
- **Triggers on:** "API," "oauth," "auth," "bearer," "key"
- **What it does:** Forces the Investigator to look for API documentation on the site first (docs page, Swagger, etc.) before trying common paths. Must make actual HTTP requests and verify response bodies contain real structured data — a 200 status code alone is not proof.
- **Why it exists:** Many crypto projects claim to have "a working API" but the endpoints return empty responses or don't exist. Docs-first approach avoids guessing and catches real implementations.

**Wallet-transact adapter** (confidence: 0.80)
- **Triggers on:** wallet transaction claims where the test wallet has insufficient funds
- **What it does:** Forces an immediate `declare_budget_limited` call when the wallet doesn't have enough funds for the required transaction, instead of wasting tool calls trying and failing.
- **Why it exists:** Without this, the Investigator would attempt swaps, fail, retry, and burn through its budget before giving up. This short-circuits the waste.

### What Each Adapter Provides

Every adapter can provide up to three things:

| Component                    | What it is                                                                                | Which adapters use it |
| ---------------------------- | ----------------------------------------------------------------------------------------- | --------------------- |
| **Claim hints**              | Advisory tips shown to the Investigator ("navigate to the feed page, wait 10 seconds...") | All four              |
| **Investigator directive**   | A hard rule the Investigator MUST follow (injected into its system prompt)                | All four              |
| **Required proof artifacts** | Things the Judge must see before saying "verified"                                        | Launchpad + Realtime  |

### Selection

If multiple adapters match a claim, the one with the **highest confidence number** wins. Most claims don't match any adapter and just get the general investigation approach.

---

## 4. Evidence Reporting — How Findings Get Recorded

During investigation, evidence is collected in two ways.

### Way 1: The Investigator AI Explicitly Reports It

The Investigator calls the `report_evidence` tool and provides:

- **Type** — what kind of evidence: `ui`, `api`, `doc`, `code`, or `negative`
- **Stage** — how far the testing got. The stages form a progression:
  1. `capability_detected` — "I can see the feature exists on the page"
  2. `interaction_possible` — "I can interact with it (buttons work, inputs accept text)"
  3. `execution_attempted` — "I tried to use it"
  4. `execution_succeeded` — "I used it and it worked"
  5. `real_output_observed` — "I saw real, meaningful output (not placeholder text)"
- **Strength** — how conclusive: `weak`, `medium`, or `strong`
- **Payload** — a text description of what was found

The system validates that type and strength are valid values and that all required fields are present. But it does **not** verify that the evidence is actually true — if the AI says "execution_succeeded, strong," the system trusts it.

### Way 2: The System Auto-Generates Evidence From Tool Results

When the Investigator uses tools, the system automatically records what happened:

| Tool action                                         | Auto-generated evidence                        |
| --------------------------------------------------- | ---------------------------------------------- |
| HTTP request returns 404                            | Negative evidence (the endpoint doesn't exist) |
| HTTP request returns 401/403                        | "Endpoint exists but needs auth" evidence      |
| HTTP request returns 200                            | "Endpoint reachable" evidence                  |
| Click on an action button (like "Search," "Submit") | "UI action attempted" evidence                 |
| File upload succeeds                                | "Upload workflow works" evidence               |
| HTTP 429 (rate limited)                             | "Backend reachable but throttled" evidence     |
| HTTP 5xx (server error)                             | Negative evidence (server is broken)           |

> [!CAUTION]
> **FIX NEEDED — New tool: `declare_untestable` for claims that live on external platforms (off-web).**
>
> The browser agent is a web verification tool. When a claim describes functionality on an external platform — a Minecraft game server, a Discord bot, a Telegram bot, a mobile app — the investigator has no way to say "I can't test this, it's not on the web." Instead it wastes steps probing irrelevant web endpoints on marketing pages, gets 404s, and the auto-evidence pipeline treats those as real negative evidence → early exit → false `larp`.
>
> **Observed in prod:** solsmp.game — a Minecraft SMP with SOL integration. C2 "1v1 duel wager system" (in-game `/battle` command) → investigator probed `/api/battle` on the marketing page → 404 → early exit → Judge → `larp`. False verdict — the Minecraft server is confirmed live with real players (C3 proved it via third-party mcsrvstat.us API). The `/battle` command is an in-game feature, not a web endpoint. C1 "SOL deposit and withdrawal" (in-game `/deposit`, `/withdraw` commands) → probed `/api/deposit` → 404 → evidence gate → generic `untestable` (INSUFFICIENT_EVIDENCE). Both claims wasted steps and produced wrong or unhelpful verdicts.
>
> **Fix — add `declare_untestable` tool to `tools/registry.ts`:**
>
> ```
> declare_untestable(
>   platform: string,   // "Minecraft game server", "Discord bot", "Telegram bot", "mobile app", etc.
>   reason: string      // Investigator's actual reasoning — why it can't test this claim
> )
> ```
>
> The `reason` is free-text — the investigator explains what it found and why web-based verification is impossible:
> - *"The deposit/withdrawal feature uses in-game /deposit and /withdraw commands on the Minecraft server solsmp.mc.gg. I can only interact with websites through a browser — I cannot connect to Minecraft game servers or execute in-game commands. The marketing website has no web-based deposit or withdrawal interface."*
> - *"The /battle command is described as a Minecraft server command executed in-game chat. There is no web UI, API endpoint, or browser-accessible interface for this feature. I have no way to join the game server and test it."*
>
> **Behavior when called:**
> 1. Immediately ends investigation for this claim — no more steps
> 2. Verdict → `untestable`, reason code → `EXTERNAL_PLATFORM`
> 3. Skips evidence gate and Judge entirely
> 4. `platform` and `reason` stored in claim evidence/detail for the user
>
> **Investigator prompt guidance:** When the site is a marketing/landing page and the claimed feature is an in-game command, bot command, or app-only feature, the investigator should first check if indirect web evidence exists (third-party APIs like mcsrvstat.us for game servers, public dashboards, status pages). If indirect verification IS possible, use it (like C3 did). `declare_untestable` is the fallback when no indirect path exists.
>
> **Edge case — premature exit guard:** The tool immediately ends investigation. Without a guard, the LLM could call it on step 1 to skip difficult claims. Some claims are partially web-testable — "Discord bot that posts portfolio updates" has a web-visible portfolio the investigator should test first. **Require at least 2 investigation steps (or 1 evidence artifact) before allowing `declare_untestable`.** If called too early, return an error: "Investigate further before declaring untestable — check for indirect web evidence first." This forces the investigator to attempt at least some web-based verification before giving up.

### Deduplication

Evidence gets deduplicated — if two artifacts have the same type, stage, and first 160 characters of payload, the second one is silently dropped. This prevents the same finding from being recorded twice.

### Where Evidence Goes

All evidence flows into a shared array that everything downstream reads from: the Evidence Gate, the Success Lock, the fast paths, the Judge, and the post-processing overrides.

---

## 5. How It All Ties Together

The full flow in order:

```
CLASSIFY (lanes)
    ↓
ADAPT (pick adapter, if any)
    ↓
INVESTIGATE (AI drives the browser, reports evidence)
    ↓
GATE (check evidence minimums by lane)
    ↓
JUDGE (AI reviews evidence, gives verdict)
    ↓
OVERRIDES (deterministic corrections to the verdict)
```

**Lanes** set the rules of the game — what kind of evidence is needed.

**Adapters** provide domain-specific guidance — bonus tips and hard requirements for specific claim types.

**The Investigator** does the actual browser work — clicking, typing, making API calls — and reports evidence as it goes.

> [!CAUTION]
> **FIX NEEDED — Aria snapshot bloat from single-character `<mark>` elements wastes ~300 tokens per snapshot.**
> Sites with letter-by-letter typing animations (typewriter effects) wrap each character in a `<mark>` tag. Playwright's `ariaSnapshot()` emits one YAML line per `<mark>`, so a single sentence like "zauth is building infrastructure for the autonomous economy" becomes ~250 individual `- mark: "z"` / `- mark: "a"` / `- mark: "u"` lines. On zauthx402.com the homepage snapshot was 4588 chars / 314 lines — most of it single-character mark garbage.
>
> **Impact:** The `full` snapshot is capped at 4500 chars (`MAX_ARIA_SNAPSHOT_CHARS`). Mark bloat fills the budget before real content (buttons, links, headings) is captured. Every step that sends the full snapshot wastes ~300 tokens on noise. Over a 3-claim parallel run (30 Sonnet calls, 366K input tokens, $1.18 total) this adds up — reducing input token waste directly reduces cost and leaves more room for actual page structure.
>
> **Why existing filters don't help:** `collapseRepetitiveGroups` only collapses **interactive** elements (lines with `[ref=@eN]`). `mark` is non-interactive, so each line passes through untouched. The `interactiveOnly` snapshot strips them (it only keeps interactive + status + structural roles), but the `full` snapshot — sent on first visit and content changes — includes everything.
>
> **Fix:** Add a post-processing pass in `extractDOM()` (in `domSummary.ts`) between the raw snapshot split and the annotation loop. Detect consecutive runs of single-character `mark` lines (regex: `/^\s*- mark: ".?"$/` or `/^\s*- mark$/`) and collapse them into a single line with the concatenated text. Example: 250 lines of `- mark: "z"` / `- mark: "a"` / ... → `- text: "zauth is building infrastructure for the autonomous economy."` This runs before `collapseRepetitiveGroups` and truncation, so the saved chars are available for real content. Non-single-character marks (e.g. `- mark: "important note"`) should be left alone — only collapse runs of marks where each has 0-1 characters.

> [!CAUTION]
> **FIX NEEDED — No `wait` tool, investigator can't wait for async content (streaming AI, delayed renders).**
> The investigator has no way to pause and let async content finish rendering. When it triggers an action that produces a delayed response (e.g. typing a chat message that triggers a streaming AI reply), the only option is `snapshot_interactive` — which takes a snapshot immediately. If the content hasn't rendered yet, the hash is unchanged, and the no-progress detector kills the investigation after 3 identical snapshots.
>
> **Observed in prod:** Investigator typed a question in an AI chat, saw "..." typing indicator and disabled textbox (proof the AI was processing), but couldn't wait for the response. Spammed `snapshot_interactive` 3 times, same hash each time, no-progress killed it.
>
> **Fix:** Add a `wait` tool — pauses for a specified duration (param: `ms`, capped at e.g. 10 seconds), then returns. No snapshot taken during the wait. The next step's automatic snapshot captures the final rendered state. The no-progress detector should exempt steps where the investigator explicitly waited (the wait itself is intentional progress). Tool definition: `wait({ ms: number })` — "Pause for a specified duration to let async content finish rendering (streaming responses, delayed API results, animations). Use after triggering an action that produces delayed output. Max 10 seconds."
>
> **Edge case — abuse guard:** Without a limit, the LLM could call `wait(10000)` repeatedly while the no-progress detector is exempted, burning the entire 120s claim budget on waiting. Cap total wait time per claim at 20-30 seconds. After the cap is hit, further `wait` calls return immediately with a message ("Wait budget exhausted — proceed with investigation"). The per-call cap (10s) limits individual waits; the per-claim cap limits cumulative waiting.

**The Evidence Gate** checks if enough work was done for the claim's lane(s). When the gate is not met, the system proceeds directly to verdict handling (strong positive lock, negative fast paths, or untestable finalization).

> [!CAUTION]
> **FIX NEEDED — Post-investigation console error summary doesn't filter by crash type, generic resource errors block success-lock.**
> After investigation ends, the monitor dumps all console errors (>5 threshold) as a single `negative/medium` evidence artifact (`orchestrator.ts:1239-1256`). It counts every `error` or `pageerror` entry — including generic `net::ERR_FAILED` resource loading failures (blocked ads, analytics scripts, CORS assets). These are noise on virtually every web app.
>
> **Observed in prod:** On zauthx402.com, all 3 claims had 9-11 `ERR_FAILED` console errors. Each got a `negative/medium` evidence artifact, which blocked success-lock on every claim ("strong positive BUT competing negative evidence exists — deferring to Judge"). Three unnecessary Judge calls added ~$0.15-0.20 to run cost. The Judge correctly dismissed the errors every time ("console errors were observed but did not prevent the core functionality from working").
>
> **Root cause:** Two separate paths turn console errors into evidence. The **per-action path** (`executeTool.ts:358`) already uses `isCrashError()` to filter — only real JS crashes (TypeError, uncaught, etc.) become negative evidence. The **post-investigation summary** does NOT use `isCrashError()` — it includes everything that passed the noise filter.
>
> **Fix:** Apply `isCrashError()` in the post-investigation summary too. Replace the current filter (`e.type === 'error' || e.type === 'pageerror'`) with `(e.type === 'error' || e.type === 'pageerror') && isCrashError(e.text)`. Only real JS crash errors get `negative/medium`. Resource loading failures (`ERR_FAILED`, `ERR_BLOCKED_BY_CLIENT`, `Failed to load resource`) are dropped from the summary. This makes both paths consistent and stops resource noise from blocking success-lock. See `orchestrator.ts:1240-1242`.

> [!CAUTION]
> **FIX NEEDED — Remove post-investigation lane correction entirely (`laneCorrection.ts`).**
> After investigation ends, `applyRuntimeLaneCorrection` (`orchestrator.ts:1269-1283`) expands the claim's lanes based on observed signals (API calls made, WebSocket detected, etc.). The corrected lanes then feed into the evidence gate — which now checks requirements the investigator was never told to cover. This creates a predictable failure: investigator told "lanes: ui" → does UI work → lane correction adds `api, realtime` → evidence gate fails for both new lanes → claim would be untestable.
>
> The only reason this doesn't break things is a safety net at `orchestrator.ts:1472-1477`: when strong positive evidence exists, the unmet gate is bypassed and the claim goes to Judge anyway. So the safety net exists solely to undo the damage lane correction causes.
>
> Lane correction also reclassifies `dataDependency` (line 1278) — adding `realtime` can flip `datasetDependency` from `optional` to `required`, which affects the post-Judge data-dependency downgrade (larp → untestable for data-dependent claims). But this reclassification is practically never relevant: if the investigator found enough realtime signals to trigger lane correction, the evidence is strong enough that the Judge won't say larp.
>
> **Observed in prod:** zauthx402.com C3 — "Multi-agent chat platform" started as `ui` only. Lane correction added `api, realtime` post-investigation. Evidence gate immediately failed for both new lanes (`API lane requires >=1 http_request attempt` / `Realtime lane requires >=10s observation`). Bypassed by the strong-positive safety net. Net effect: log noise, zero impact on verdict.
>
> **Fix:** Delete `laneCorrection.ts` and remove the call site at `orchestrator.ts:1266-1283`. The evidence gate should only evaluate lanes the investigator was actually given upfront. The initial `dataDependency` classification (computed from claim text + original lanes at line 431) is correct and sufficient — it doesn't need post-investigation reclassification. The strong-positive evidence gate bypass at line 1472 can also be removed once lane correction is gone, since the gate will only check lanes the investigator targeted.

**The Judge** reviews all evidence and makes the call. But at multiple points before and after the Judge, **deterministic overrides** can bypass or correct the verdict based on hard rules.

---

## 6. All Overrides That Change the Final Result

These are hard-coded rules that can override or bypass the Judge's decision. They exist to catch obvious cases that don't need AI judgment, and to correct mistakes the Judge might make.

There are **six categories** of overrides, listed in the order they run.

### Category 1: Pre-Judge Deterministic Exits

These fire during investigation, before the Judge ever sees the evidence. Each one short-circuits the entire pipeline for a claim (or all claims).

| Override                  | When it fires                                                                                                                                                                                                                                                                     | Result                                                                                   | Logic                                                                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Cloudflare block**      | Site shows a "Just a moment" challenge page                                                                                                                                                                                                                                       | All claims → **untestable**                                                              | We can't even load the site. No point investigating.                                                                  |
| **Hard-unreachable site** | Initial navigation fails with a hard network error (DNS not resolved, connection refused, address unreachable, internet disconnected). The system retries once after a 1.5s backoff with a 12s timeout. If the retry also fails, the site is considered persistently unreachable. | All claims → **site_not_functioning** (confidence 0.85 if persistent, 0.65 if transient) | The site doesn't exist or is completely down. Detection lives in `isHardUnreachableSiteError()` in `orchestrator.ts`. |

> [!CAUTION]
> **FIX NEEDED — Navigation timeout not treated as unreachable.**
> A `page.goto` timeout (e.g. `Timeout 15000ms exceeded`) is NOT matched by `isHardUnreachableSiteError()` — that function only checks for DNS, connection-refused, and address-unreachable patterns. When a site hangs and times out on initial navigation, the error falls through to the generic handler which assigns **inconclusive** (confidence 0.15) instead of **site_not_functioning**. A site that can't load within 15 seconds on initial navigation is effectively down.
>
> **Fix:** Wrap the initial `page.goto` (orchestrator.ts:792) in its own try/catch that detects timeout errors and routes them into the same retry-then-verdict path as DNS failures. Do NOT add `/timeout.*exceeded/` to the shared `isHardUnreachableSiteError()` function — that function is called at 5+ sites throughout the codebase (lines 268, 288, 1863, 3010, 3158), and adding timeout patterns globally would misclassify mid-investigation timeouts as "site not functioning."
>
> **Implementation approach — local try/catch, not global pattern:**
>
> 1. **Wrap the initial `page.goto` at line 792 in a dedicated try/catch** that matches `/timeout.*exceeded/i` on the error message. When matched, call `confirmPersistentUnreachable()` with the same retry logic as DNS failures. If the retry also times out → `site_not_functioning` (0.85). If the retry succeeds → continue investigation (the site was just slow on first load).
>
> 2. **Update `confirmPersistentUnreachable()` to accept an optional `treatTimeoutAsHard` flag.** Currently the retry at line 288 checks `isHardUnreachableSiteError(retryError)` — which wouldn't match a timeout on the retry either. When the flag is set, the retry path should also accept timeout errors as "persistent unreachable" confirmation. This keeps the shared utility unchanged while allowing the initial-navigation caller to opt in to timeout handling.
>
> 3. **Leave all other call sites untouched.** Mid-investigation timeouts from `goto_url` are already caught internally (`gotoUrl.ts:26-28`) and returned as tool result text — they never reach `isHardUnreachableSiteError`. Pool-level and top-level error handlers (lines 3010, 3158) continue using the original function, so mid-investigation Playwright timeouts that somehow bubble up are still classified as `inconclusive` (correct — the site loaded initially, something broke mid-investigation).
>
> **Why not modify `isHardUnreachableSiteError` globally:** The function is the system's answer to "is this site fundamentally unreachable?" A site that loaded fine for 3 claims and then timed out on a subpage during claim 4 is NOT fundamentally unreachable — it's having a transient issue. Only the initial navigation timeout carries the semantic weight of "this site can't load at all."

| **Wallet funding failed** | Couldn't fund the test wallet and all remaining claims need a wallet | Wallet-only claims → **inconclusive** | Can't test wallet features without money. |
| **Stuck-loading short-circuit** | SPA framework detected (React, Vue, etc.) but page never rendered interactive content — a loading spinner/skeleton persists after a 4-second recheck | Claim → **broken** (reason: `SITE_LOAD_STALLED`) | The site's code exists but the app never hydrated. No point running the Investigator on a loading spinner. |
| **Stale UI short-circuit** | Page has zero inputs, zero buttons, zero API calls, zero endpoints, no tech signals, no WebSocket, no navigation | Strong negative evidence injected, skip to verdict | The page is basically dead. Nothing to test. |
| **Success Lock** | Investigator found strong positive proof (execution_succeeded or real_output_observed) AND zero competing medium-or-stronger negatives | Claim → **verified** (Judge skipped) | The evidence is so clear that AI judgment adds no value. |
| **Evidence gate unmet** | Investigator didn't gather enough evidence for the claim's lane(s) and no strong positive proof exists | Claim → **untestable** (with detail on what was missing) | Can't judge a claim without the right kind of evidence. |
| **Strong negative fast path** | Strong negative proof exists AND zero strong positives | Claim → **larp** (Judge skipped) | Clear proof of fakeness. |
| **Conclusive negative pattern** | 3+ medium-or-stronger negative artifacts AND zero strong positives | Claim → **larp** (Judge skipped) | Overwhelming negative evidence from multiple angles. |
| **Cost hard cap** | LLM spend for the entire run exceeds $1.00 | Remaining unresolved claims → **untestable** | Budget protection — stop burning money. |
| **Producer path broken** | Claim requires a data source AND all probes to that source returned 404 AND no strong positive evidence | Claim → **larp** | The API/data source the feature needs doesn't exist. The feature can't possibly work. |

### Category 2: Judge Retry Guardrails

When the Judge returns "retry" (meaning "I need more investigation"), these guardrails decide whether to actually retry or force a verdict immediately.

| Guardrail                       | When it fires                                                                              | Result                  | Logic                                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------- | -------------------------------------------------------------------------------------------------- |
| **Stale UI + retry**            | Judge wants retry but the page is basically dead                                           | Forced → **larp**       | Nothing to investigate on a dead page — retry would waste steps scrolling the same static content. |
| **Strong negatives + retry**    | Judge wants retry but strong negative proof already exists and no strong positives compete | Forced → **larp**       | We already have proof it's fake. No point investigating more.                                      |
| **No feedback**                 | Judge wants retry but provided no guidance on what to investigate                          | Forced → **untestable** | Can't retry without knowing what to look for.                                                      |
| **Hard cost cap**               | Judge wants retry but the run already spent > $1.00                                        | Forced → **untestable** | Budget exhausted.                                                                                  |
| **Soft cost cap**               | Judge wants retry but the run already spent > $0.50                                        | Forced → **untestable** | Retry disabled by cost policy.                                                                     |
| **Non-executable feedback**     | Judge gave retry feedback but it doesn't map to any concrete investigator action           | Forced → **untestable** | Vague feedback like "look harder" isn't actionable.                                                |
| **Claim timeout**               | Judge wants retry but this claim's time budget is used up                                  | Forced → **untestable** | No time left.                                                                                      |
| **No new evidence after retry** | Retry ran, Investigator found nothing new, and strong negative evidence already exists     | Forced → **larp**       | We tried twice, found nothing new, and the negatives stand.                                        |
| **Double retry**                | Judge returns "retry" again after already getting one retry                                | Forced → **untestable** | We only retry once. A second request means the Judge can't decide.                                 |

### Category 3: Post-Judge Verdict Corrections

These fire inside the Judge function itself, right after the LLM returns a verdict. They catch false positives the AI might produce by enforcing hard evidence rules.

| Override                            | When it fires                                                                                                             | What happens           | Why                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------- |
| **Verified + no execution attempt** | Judge says "verified" but the Investigator never attempted to execute the feature (no click, no form submit, no API call) | Overridden to **larp** | You can't verify something you didn't try. The AI hallucinated success. |

> [!CAUTION]
> **FIX NEEDED — "Verified + no execution attempt" should override to `untestable`, not `larp`.**
>
> No execution attempt means we have no evidence either way — the investigator never tried the feature. This could happen because it ran out of steps, spent budget fighting wallet connection, got stuck on auth, or simply didn't reach the feature. None of these prove the feature is fake.
>
> `larp` means "we have evidence this is fraudulent." No execution attempt means zero evidence — that's `untestable` ("couldn't verify because no execution was attempted"), not a fraud signal. The stale UI case (truly dead page with nothing to click) is already caught by its own separate override → `larp`, so genuine dead pages are still handled correctly.
>
> **Fix:** In the post-Judge verdict correction logic, change the "Verified + no execution attempt" override from `larp` to `untestable`. Keep the stale UI override as `larp` (a page with zero inputs and zero API calls genuinely can't have working features).
| **Verified + auth blocked (with attempt)** | Judge says "verified" but the site required login/wallet, we tried to interact but couldn't get past the auth wall | Overridden to **untestable** | We tried but got locked out. The feature might exist behind auth, but we can't confirm it. |
| **Verified + auth blocked (no attempt)** | Judge says "verified" but the site required login/wallet and we didn't even attempt to interact | Overridden to **larp** | We were locked out and didn't even try. The Judge saw nothing real. |
| **Verified + expected output not captured (with attempt)** | The claim expects observable output ("copy URL," "generate report") and execution was attempted, but no real output was observed | Overridden to **broken** | We tried the feature but the output step didn't work. Feature exists but is broken. |
| **Verified + expected output not captured (no attempt)** | Same as above but execution was never even attempted | Overridden to **larp** | Didn't try and didn't see output. The AI hallucinated. |

> [!CAUTION]
> **FIX NEEDED — "Verified + expected output not captured (no attempt)" should also be `untestable`, not `larp`.**
>
> Same reasoning as the "Verified + no execution attempt" fix above. "No attempt + no output" doesn't mean fake — it means we never tried. The missing output is expected because we never executed the feature. The stale UI override already catches dead pages. Change this override from `larp` to `untestable`.
| **Verified + stale UI** | The page had zero inputs AND zero API calls, yet the Judge says verified | Overridden to **larp** | A dead page can't have working features. |

### Category 4: Post-Judge Data-Dependency Downgrade

This fires after all the above, right before the claim result is finalized.

| Override                                        | When it fires                                                                                                                                                                             | What happens                 | Why                                                                                                                                                  |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Larp + dataset required + not proven broken** | Judge (or a fast path) says "larp," but the claim requires a dataset (e.g., "marketplace shows listings"), the data source wasn't proven broken, and there's no medium+ negative evidence | Downgraded to **untestable** | The feature *might* work with real data — we just saw an empty page because there were no listings. We can't call it fake without stronger evidence. |

### Category 5: The finalizeClaim Wrapper

Every claim passes through this as the very last step before being returned. It applies one final policy:

| Override                                 | When it fires                                                                                                                                                                                                                                    | What happens                                                                                                                                                                     | Why                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Missing prerequisites + not verified** | The claim's investigation identified missing prerequisites (login required, wallet connection needed, etc.) AND the claim wasn't verified AND the verdict is NOT a well-supported negative (`larp`/`broken` backed by medium+ negative evidence) | Status overridden to **untestable**, evidence text changed to "Untestable in beta environment: required prerequisite(s) unavailable (login required; wallet connection failed)." | Product policy: if we couldn't test because of a missing precondition, we don't want to say "larp" — we genuinely couldn't test it. But if the Investigator managed to verify it despite the missing prerequisites, we keep the verified result. And if the Judge said "larp" or "broken" with concrete evidence (console errors, rate limits, broken UI), we preserve that verdict — the issue isn't "missing data," it's "the site is broken." |

### Category 6: Post-All-Claims Overrides

After ALL claims for a token have been processed, these cross-claim adjustments run:

| Override                      | When it fires                                                                                                                              | What happens                                                     | Why                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **Drain detection**           | At any point during investigation, the test wallet lost funds unexpectedly                                                                 | **ALL claims** for the entire token → **larp** (confidence 0.99) | The site stole money. Everything it claims is fraudulent. This is the nuclear option.          |
| **Dependency-aware upgrades** | Claim A proved a shared resource is broken (e.g., "the API returns 404"). Claim B was marked untestable but depends on that same resource. | Claim B upgraded from **untestable** → **larp**                  | We know WHY Claim B couldn't be tested — the thing it depends on was proven broken by Claim A. |
