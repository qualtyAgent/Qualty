# Test Runs Reference — Bugs Found Per Run

> Post-implementation checklist: re-run each token after implementing all fixes from `browser-agent-mechanics.md` and verify the listed issues are resolved.
>
> Date: 2026-03-03

---

## Quick Reference

| # | Site | Token | CA | Issues |
|---|------|-------|----|--------|
| 1 | percolator-vision.xyz | $VISION | `8646cVbPJsj7eMEhbUhA1am21c1E4r7pCrRqxrngBAGS` | 5 |
| 2 | candor.codes | $CANDOR | `7sLctk9oWtWtBdd39Nu6LSdbjLXjuRxLJW6QCUEypump` | 2 |
| 3 | zauthx402.com | $ZAUTH | `DNhQZ1CE9qZ2FNrVhsCXwQJ2vZG8ufZkcYakTS5Jpump` | 4 |
| 4 | solsiege.com | $SIEGE | `JBxEqfH8vzyUCXmWvTesN41ccbxoaESXxuJG9LFWpump` | 5 |
| 5 | solsmp.game | $SOLSMP | `FAeiC8JTDJ3YKB9sNQM5YFAFLzt3RkasHWXd78a1pump` | 1 |
| 6 | solrefund.fun | $REFUND | `GezzbAEccVfnQ1du7WDUcDrh6DTFG86EzvLWPV52pump` | 1 |
| 7 | molt.id | $MOLTID | `moLtguTf84g34S34PbnJDRKR1FXb5di1UCRsnB7hKjE` | 3 |

---

## Run 1: percolator-vision.xyz ($VISION)

**CA:** `8646cVbPJsj7eMEhbUhA1am21c1E4r7pCrRqxrngBAGS`
**Website:** https://www.percolator-vision.xyz/
**Run ID:** `f9d4ea58` | **Cost:** $0.76 | **Time:** 57s
**Claims:** 3 parallel — fork scanner (C1), live market dashboard (C2), token-gated AI chat (C3)
**Verdicts:** C1 verified, C2 untestable, C3 verified

### Issue 1: `wallet-transact` keywords miss token-gated claims

**Claim:** C3 — "Token-gated AI briefing chat interface" (pass: wallet holding 50K+ VISION tokens unlocks AI chat)
**What happened:** C3 classified as `wallet-connect` only — none of the `wallet-transact` keywords appeared. Preflight decided "No on-chain claims detected — skipping wallet funding." Wallet created with 0 SOL, 0 tokens. When the investigator tried `swap_tokens` to buy VISION, Jupiter simulation failed because wallet had nothing.
**Why it's wrong:** Testing this claim requires swapping SOL for 50K+ VISION tokens — an on-chain transaction needing a funded wallet. The classifier can't infer the chain: token-gated → need tokens → need to swap → need SOL.
**File:** `claimClassifier.ts`

### Issue 2: `swap_tokens` doesn't call `fundOnDemand`

**Claim:** C3 — same as above
**What happened:** After the classifier missed the transact lane, the investigator discovered it needed tokens mid-investigation and called `swap_tokens(mint="8646cVbP...", amount_sol=0.005)`. The tool passed the `!walletContext.session` guard (session exists, just unfunded), went straight to Jupiter with 0 SOL → "Simulation failed: [object Object]". The `fundOnDemand` callback exists but `swap_tokens` never calls it.
**Extra bug:** The error `[object Object]` is a serialization bug — the Jupiter error object wasn't stringified.
**File:** `swapTokens.ts`

### Issue 3: `connect_wallet` auto-evidence too strong — false verified via success-lock

**Claim:** C3 — same as above
**What happened:** `connect_wallet` auto-generated `execution_succeeded` / `strong` evidence when the page changed after wallet connection. Combined with wallet lane having no evidence gate → success-lock fired → C3 auto-verified → Judge skipped. The pass condition (50K tokens + AI market data response) was never tested. The token gate showed "0 / 50K" but the chat opened anyway (gate not enforced or separate from chat widget).
**Why it's wrong:** Connecting a wallet is a prerequisite step, not proof of any feature. C3 should have gone to the Judge who would have noticed the pass condition wasn't met.
**File:** `connectWallet.ts:435-446`

### Issue 4: No `wait` tool — streaming AI response never captured

**Claim:** C3 — same as above
**What happened:** Investigator typed a question in the AI chat ("What are the current market positions and $VISION burns?"), submitted it, saw the AI typing indicator "..." and disabled textbox. Then called `snapshot_interactive` 3 times — same DOM hash each time because the AI was still streaming. No-progress detector killed the investigation after 3 identical snapshots.
**Why it matters:** The investigator had no tool to pause and wait. A `wait(ms)` tool (capped at 10s) would let it wait for the streaming response to finish, then the next snapshot captures the rendered output.
**File:** new tool needed

### Issue 5: Realtime adapter too strict on change detection

**Claim:** C2 — "Live multi-program perpetual market dashboard"
**What happened:** Dashboard was displaying real data — TVL 210.65 SOL, 9 markets, 358 traders, API endpoints returning live prices (`/api/sol-price` → `{"price":83.81}`). Investigator used a 12-second `setTimeout` to compare values. All values identical — no change. Site uses HTTP polling (not WebSockets). The realtime adapter requires visible data changes between snapshots, and the market was simply quiet (0 open positions → nothing to change).
**Verdict:** `untestable` — "Required dataset/items unavailable (empty state observed)." This is wrong — the dashboard is far from empty, it's a real dashboard with real data in a quiet market.
**File:** adapter config / realtime-feed adapter

---

## Run 2: candor.codes ($CANDOR)

**CA:** `7sLctk9oWtWtBdd39Nu6LSdbjLXjuRxLJW6QCUEypump`
**Website:** https://candor.codes/
**Run ID:** `7d08e710` | **Cost:** $1.63 | **Time:** 124s
**Claims:** 3 parallel — live event timeline (C1), session replay viewer (C2), alert rule webhooks (C3)
**Verdicts:** C1 broken, C2 larp, C3 larp

### Issue 1: Navigation timeout not treated as unreachable

**Claim:** C3 — "Alert rule webhook system"
**What happened:** During post-Opus investigation, the app started returning 502 Bad Gateway (Railway hosting). Two consecutive `goto_url` calls timed out: "Timeout 15000ms exceeded." The `isHardUnreachableSiteError()` function only checks for DNS, connection-refused, and address-unreachable patterns — it does NOT match navigation timeouts. The error fell through to the generic handler. C3 ended up as `larp` (NEGATIVE_PROOF) when the more accurate verdict after a 502 would be `broken` or `site_not_functioning`.
**File:** `orchestrator.ts:247-255`

### Issue 2: Realtime evidence gate AND vs OR

**Claim:** C1 — "Live agent event timeline dashboard"
**What happened:** C1 had `realtime, ui` lanes. The investigator made 3 WebSocket connection checks (all confirmed 0 WebSocket connections — the dashboard doesn't use WebSockets), but `realtimeObservationMs=0`. Gate reported unmet: "Realtime lane requires >=10s observation AND >=1 connection probe." Had to be bypassed because strong evidence existed. The investigator DID do connection probes (3 of them) but the gate required ALL conditions including 10s observation.
**File:** `evidenceGate.ts:65-69`

### Other observations (not new bugs)

- **Pre-connect fake demo data:** Dashboard showed convincing mock MCP tool calls before wallet connection. After connect → "Proxy Offline", 0 events, empty state. Good pattern for the investigator to spot.
- **App instability:** Railway-hosted app went down with 502 during the run. C3 was the main victim.
- **C1 wasted 4 steps browsing GitHub source code** despite the system prompt saying "code presence is not verification evidence."
- **29-31 console errors** on all claims (same `ERR_FAILED` pattern as zauthx402, but not the primary observation site for that CAUTION).

---

## Run 3: zauthx402.com ($ZAUTH)

**CA:** `DNhQZ1CE9qZ2FNrVhsCXwQJ2vZG8ufZkcYakTS5Jpump`
**Website:** https://zauthx402.com
**Run ID:** `5802fd34`
**Claims:** 3 parallel — x402 endpoint verification database (C1), API key management dashboard (C2), multi-agent chat platform (C3)

### Issue 1: Aria snapshot mark bloat (~300 tokens wasted per snapshot)

**What happened:** Site uses a typewriter animation wrapping each character in `<mark>`. Playwright's `ariaSnapshot()` emits one YAML line per mark — a single sentence becomes ~250 lines of `- mark: "z"` / `- mark: "a"` noise. The `full` snapshot (capped at 4500 chars) fills up with single-character marks before real content (buttons, links, headings) is captured.
**Impact:** ~300 wasted tokens per step. Over a 3-claim run (30 Sonnet calls, 366K input tokens), this adds up.
**File:** `domSummary.ts`

### Issue 2: Console error summary blocks success-lock with generic resource errors

**What happened:** All 3 claims had 9-11 `net::ERR_FAILED` console errors (blocked ads, analytics, CORS). Post-investigation summary turned each into a `negative/medium` evidence artifact. This blocked success-lock on every claim ("strong positive BUT competing negative evidence"). Three unnecessary Judge calls added ~$0.15-0.20. The per-action path already filters with `isCrashError()`, but the post-investigation summary does NOT.
**File:** `orchestrator.ts:1240-1242`

### Issue 3: Realtime evidence gate AND vs OR

**Claim:** C1 — lanes `api, realtime, ui`
**What happened:** Investigator made 5 HTTP requests with real JSON responses (live status fields, `lastTested`, `uptime`) but `realtimeObservationMs=0` and `realtimeConnectionProbes=0`. Gate reported unmet — bypassed only because strong positive evidence existed.
**File:** `evidenceGate.ts:65-69`

### Issue 4: Lane correction adds post-investigation requirements

**Claim:** C3 — "Multi-agent chat platform"
**What happened:** Started as `ui` only. `applyRuntimeLaneCorrection` added `api, realtime` post-investigation based on observed signals. Evidence gate immediately failed for both new lanes ("API lane requires >=1 http_request attempt" / "Realtime lane requires >=10s observation"). Bypassed by the strong-positive safety net. Net effect: log noise, zero impact on verdict.
**File:** `laneCorrection.ts`, `orchestrator.ts:1266-1283`

---

## Run 4: solsiege.com ($SIEGE)

**CA:** `JBxEqfH8vzyUCXmWvTesN41ccbxoaESXxuJG9LFWpump`
**Website:** https://solsiege.com
**Run ID:** `5613c7ac`
**Claims:** 3 — token-gated AI briefing chat (C1), portfolio analytics dashboard (C2), token withdrawal to wallet (C3)

### Issue 1: Budget-rejected swaps produce generic untestable text

**What happened:** When a token gate required more tokens than 0.1 SOL could buy, `swap_tokens` returned "Swap rejected: would exceed session spending budget." No evidence emitted. Final verdict: generic "Untestable in beta environment: required prerequisite(s) unavailable." The user gets no context about what happened.
**File:** `swapTokens.ts`, `finalizeClaim` logic

### Issue 2: `swap_tokens` reports raw token units — LLM misinterprets by 6 orders of magnitude

**Claim:** C3 — "Token withdrawal to wallet"
**What happened:** Swapped 0.09 SOL for $SIEGE. `swap_tokens` reported "608,688,431,464 tokens" (raw Jupiter `outAmount` with no decimal adjustment). Actual amount: ~608,688 tokens (6-decimal token). Withdrawal threshold: 1,000,000. Judge saw "608 billion tokens but button locked" → called it `broken`. Reality: 608K < 1M — insufficient budget, not broken.
**File:** `swapTokens.ts:165,175`

### Issue 3: `sellBackTokens` / `get_wallet_balance` hardcode standard Token Program

**What happened:** $SIEGE uses Token-2022. All query points hardcode the standard Token Program address. At cleanup: `sellBackTokens` queried with standard program → 0 results → "No SPL token accounts found" → $SIEGE tokens permanently stranded in ephemeral wallet. `get_wallet_balance` also reported "0.00 (not held)" for tokens the wallet actually held.
**Files:** `wallet-swap.ts:64`, `getWalletBalance.ts:32`

### Issue 4: `connect_wallet` auto-evidence too strong

**What happened:** Same pattern as percolator-vision — wallet connection alone generated `execution_succeeded` / `strong`, success-lock fired, feature never tested. (Reinforces the fix needed from Run 1 Issue 3.)
**File:** `connectWallet.ts:435-446`

### Issue 5: `swap_tokens` doesn't call `fundOnDemand`

**What happened:** Same pattern as percolator-vision — investigator needed to swap but wallet wasn't funded for the right lane. (Reinforces Run 1 Issue 2.)
**File:** `swapTokens.ts`

---

## Run 5: solsmp.game ($SOLSMP)

**CA:** `FAeiC8JTDJ3YKB9sNQM5YFAFLzt3RkasHWXd78a1pump`
**Website:** https://solsmp.game
**Run ID:** `972be9df` | **Cost:** $0.56 | **Time:** 74s
**Claims:** 3 parallel — SOL deposit/withdrawal (C1), 1v1 duel wager (C2), persistent multiplayer world (C3)
**Verdicts:** C1 untestable, C2 larp (false), C3 verified

### Issue 1: No `declare_untestable` tool for off-web/external platform claims

**Claims:** C1 (in-game `/deposit`, `/withdraw` commands) and C2 (in-game `/battle` command)
**What happened:** Both features are Minecraft server commands, not web features. Investigator probed `/api/battle` on the marketing page → 404 → early exit → Judge → `larp`. False verdict — C3 proved the Minecraft server is confirmed live with real players via mcsrvstat.us API. C1 got generic `untestable` (INSUFFICIENT_EVIDENCE). The investigator had no way to say "I can't test this, it's not on the web."
**File:** new `tools/declareUntestable.ts`, `tools/registry.ts`

---

## Run 6: solrefund.fun ($REFUND)

**CA:** `GezzbAEccVfnQ1du7WDUcDrh6DTFG86EzvLWPV52pump`
**Website:** https://solrefund.fun
**Run ID:** `edddeb67`
**Claims:** 2 — wallet scanner for locked SOL (C1), SOL reclaim transaction execution (C2)
**Verdicts:** both `broken`
**Note:** Suspected drainer — see `docs/investigations/solrefund-fun.md`

### Issue 1: `connect_wallet` fails on wallet-adapter modal

**What happened:** Site has "◎ Connect" button — emoji prefix breaks `^connect$` regex. After wallet-adapter modal opened, `clickByPattern` couldn't click the Phantom option (bare `<li>`/`<div>`, no ARIA roles for Playwright locators to target). JS fallback `window.solana.connect()` connected provider but bypassed the adapter's React state machine → app UI still gated. Both claims → `broken`.
**File:** `connectWallet.ts:305-309` (regex), `connectWallet.ts:318-322` (modal click)

---

## Run 7: molt.id ($MOLTID)

**CA:** `moLtguTf84g34S34PbnJDRKR1FXb5di1UCRsnB7hKjE`
**Website:** https://www.molt.id → https://app.molt.id
**Run ID:** `b922040a` | **Cost:** $2.29 | **Time:** 127s
**Claims:** 3 parallel — domain minting interface (C1), OpenClaw agent config (C2), agent wallet operations (C3)
**Verdicts:** C1 untestable, C2 larp, C3 larp

### Issue 1: `connect_wallet` fails on wallet-adapter modal ("Select Wallet" not matched)

**What happened:** Site uses "Select Wallet" button — not matched by any pattern in the regex. Same downstream failure as solrefund: modal click fails via Playwright locators, JS fallback bypasses adapter state. All 3 claims burned ~40-60s each fighting wallet connection. ~15 failed `connect_wallet` calls across all claims. The LLM eventually figured out the manual path (click "Select Wallet" → click "Phantom Detected").
**File:** `connectWallet.ts:305-309` (regex), `connectWallet.ts:318-322` (modal click)

### Issue 2: Consent gate DOM fallback broken on React checkboxes

**What happened:** `app.molt.id` has a Terms checkbox consent overlay. Deterministic handler tried to toggle it: `checkboxStateBefore=false, checkboxStateAfter=false, toggled=true`. Setting `checkbox.checked = !checked` doesn't fire React's synthetic events. LLM had to manually click the checkbox on all 3 claims, wasting steps each time.
**File:** consent gate handler (deterministic gate in orchestrator/preflight)

### Issue 3: Hard cost cap killed C1 before Judge (cascading)

**What happened:** Total run cost $2.29 (cap $1.00). Opus Input Unlock: 7 calls, $1.06 (46% of total) — escalated for consent overlay + input field + failed wallet connections. By the time C1 reached the minting step, other claims had pushed cost past $1.00. C1 had strong evidence (domain input, availability check, "Minting..." state, "Generating NFT artwork..." toast) but Judge never invoked. Verdict: bare `TIME_BUDGET_EXHAUSTED` (0.51).
**Root cause:** Cascading from issues #1 and #2 above. Not a standalone fix — resolves when wallet connection and consent gate are fixed. Even after fix, C1 would correctly be `untestable` (mint costs 0.4 SOL, wallet has 0.1 SOL) but with proper Judge reasoning instead of bare cost-cap text.

---

## CAUTION Cross-Reference

Maps each CAUTION in `browser-agent-mechanics.md` to the run(s) that exposed it.

| CAUTION | File to fix | Observed in |
|---------|-----------|-------------|
| `wallet-transact` keywords miss token-gated claims | `claimClassifier.ts` | percolator-vision (C3), solsiege |
| `swap_tokens` doesn't call `fundOnDemand` | `swapTokens.ts` | percolator-vision (C3), solsiege |
| Budget-rejected swaps lose context | `swapTokens.ts` + `finalizeClaim` | solsiege |
| `swap_tokens` raw token units | `swapTokens.ts:165,175` | solsiege (C3) |
| `sellBackTokens` / `get_wallet_balance` Token-2022 | `wallet-swap.ts`, `getWalletBalance.ts` | solsiege |
| `connect_wallet` auto-evidence too strong | `connectWallet.ts:435-446` | percolator-vision (C3), solsiege |
| `connect_wallet` wallet-adapter modal failure | `connectWallet.ts:305-327` | solrefund, molt.id |
| Consent gate broken on React checkboxes | consent gate handler | molt.id |
| Realtime evidence gate AND vs OR | `evidenceGate.ts:65-69` | zauthx402 (C1), candor (C1) |
| Realtime adapter too strict on change detection | adapter config | percolator-vision (C2) |
| Console error summary unfiltered | `orchestrator.ts:1240-1242` | zauthx402 |
| Lane correction removal | `laneCorrection.ts` | zauthx402 (C3) |
| Aria snapshot mark bloat | `domSummary.ts` | zauthx402 |
| No `wait` tool | new tool | percolator-vision (C3) |
| Navigation timeout not treated as unreachable | `orchestrator.ts:247-255` | candor (C3) |
| `declare_untestable` tool | new `tools/declareUntestable.ts` | solsmp (C1, C2) |
| "Verified + no execution attempt" → larp is too harsh | post-Judge verdict correction | (no specific run — logic review) |
