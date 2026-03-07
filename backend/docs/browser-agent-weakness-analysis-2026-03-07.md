# Browser Agent Weakness Analysis — 2026-03-07

7 verification runs analyzed. 2 confirmed false verifications, 2 wrong untestables (should be larp).

## Verdict Summary

| Site | Claims | Verified | Larp | Untestable | Broken | False Positives |
|------|--------|----------|------|------------|--------|-----------------|
| clawvault.cc | 3 | 0 | 0 | 2 | 1 | 0 |
| ai.farnsworth.cloud | 3 | 0 | 1 | 2 | 0 | 0 |
| syfrcoin.com | 2 | **1** | 0 | 1 | 0 | **1 (C2)** |
| sol-trace.com | 1 | 0 | 0 | 1 | 0 | 0 (should be larp) |
| www.molt.id | 3 | 0 | 0 | 3 | 0 | 0 (C2 should be larp) |
| zauthx402.com | 3 | **2** | 0 | 1 | 0 | **1 (C1)** |
| agenc.tech | 3 | **1** | 2 | 0 | 0 | 0 (override saved it) |

---

## Root Causes

### 1. SUCCESS_LOCK fires on auth/infra API calls, not feature calls

**Observed in:** zauthx402.com C1 (Vector web app security scanner)

**What happened:** Agent clicked "Connect with Phantom" on the Vector page. Network monitor detected 3 API calls returning 200 (`/platform/auth/nonce`, `/platform/auth/verify`, `/platform/portal`). The `executeTool.ts` click handler auto-emitted `execution_succeeded/strong` evidence because it saw 2xx responses. `SUCCESS_LOCK` saw strong positive evidence with no competing negatives — terminal verified. But those API calls were for *authentication*, not for the claimed security scanner. The agent never ran a scan — the "Start Attack" button stayed disabled throughout.

**The mechanism:** In `executeTool.ts` (line ~494-506), any click on an `isActionLabel()` button that produces 2xx API calls emits `execution_succeeded/strong`. The word "Connect" is in `ACTION_KEYWORDS` (`postActionProbe.ts` line 21). So clicking "Connect with Phantom" triggers auto-evidence for auth endpoints, which is indistinguishable from feature success.

**Code path:**
1. `isActionLabel("Connect with Phantom")` → `true` (matches "connect")
2. Network monitor sees `POST /platform/auth/nonce → 200`, `POST /platform/auth/verify → 200`, `GET /portal → 200`
3. Auto-evidence: `{ type: 'api', stage: 'execution_succeeded', strength: 'strong' }`
4. `hasStrongPositiveProof()` → `true`
5. No competing negatives → `SUCCESS_LOCK` fires → **verified**

---

### 2. LLM report_evidence misclassifies static page content as real_output_observed

**Observed in:** syfrcoin.com C2 (Company trading portfolio viewer)

**What happened:** The agent navigated to `/trading` and read a static page showing hardcoded trading stats (1,471 trades, 79% win rate, "Data from MyFXBook" footer). It called `report_evidence` with `stage: real_output_observed` and `strength: strong`. This triggered `SUCCESS_LOCK` → verified. But the page was completely static — no action was triggered, no output was produced. The data contradicted the homepage (0 trades there) and all trades had identical timestamps (03/04/2026 19:55).

**The mechanism:** The LLM has full discretion over the `stage` field in `report_evidence` (`reportEvidence.ts`). Nothing validates that the LLM actually triggered an action before claiming `real_output_observed`. The registry description says "saw real system output/data/state change" but doesn't enforce it.

**Additional red flags the agent missed:**
- Homepage showed `0 trades`, `Win Rate 0%` while `/trading` showed `1,471 trades`, `79% win rate` — contradictory data
- "AI Daily Return" values cycled between snapshots (0.4% → 0.3% → 0.5%) without user interaction — animated counters
- All 15+ closed trades had identical timestamps — batch-generated fake data
- The C1 investigator confirmed zero WebSocket/SSE connections on the same page
- `/swagger.json` returned the SPA HTML shell (React catch-all), not actual API docs

---

### 3. SIBLING_BUDGET_SAFETY_NET doesn't check causal relationship

**Observed in:** www.molt.id C2 (OpenClaw Solana program deployment)

**What happened:** C1 (domain minting) declared budget-limited because minting costs 0.4 SOL but wallet had 0.1 SOL. C2 (OpenClaw program deployment) had no execution attempts and failed the evidence gate. The safety net saw "sibling budget block + no execution attempt" → `untestable`. But C2's feature (Solana program deployment) has **nothing to do** with minting a domain. The Opus advisor had correctly recommended `larp` with strong reasoning:
- OpenClaw is described in docs as a Cloudflare Workers AI service, not a Solana program deployer
- `docs.molt.id/openclaw-service` and `docs.molt.id/openclaw` both returned 404
- The GitHub org `moltdotid` has zero public repositories
- No UI or documentation exists for program compilation/deployment anywhere on the platform

**The mechanism:** In `orchestrator.ts` (lines 1642-1662), the only check is `siblingBudgetBlocks.length > 0` AND `!activation.hasAttempt`. There's no check whether the blocked action is actually a prerequisite for the current claim's feature. Any sibling budget block rescues any sibling claim without execution attempts.

---

### 4. Agent explores GitHub source code instead of testing live features

**Observed in:** agenc.tech C1 (Agent task escrow smart contract)

**What happened:** The investigator spent all 11 steps reading Rust source code on GitHub (`tetsuo-ai/AgenC` repo: `create_task.rs`, `complete_task.rs`). It found real Anchor framework code with PDA derivation, escrow transfers, and proof validation. The Judge said "verified" based on the code evidence. The `JUDGE_OVERRIDE` (stale UI override) caught this — zero inputs + zero API calls on the actual site → forced to `larp`.

**Why the code is meaningless:** C2's investigator later confirmed via Solana RPC calls that:
- The program address `5j9ZbT3mnPX5QjWVMrDaWFuaGf8ddji6LW1HVJw6kUE7` is NOT executable on mainnet (it's a regular wallet with ~34.8 SOL)
- The account does not exist on devnet
- `Anchor.toml` explicitly states "Mainnet intentionally not configured yet"

**Root cause:** The investigator prompt doesn't explicitly prohibit treating GitHub code as proof of a working feature. Source code proves the code *exists*, not that it's *deployed and functional*. The stale-UI override saved this one, but if the site had even a single input field, the override wouldn't have fired.

---

### 5. No-progress detector kills investigations without emitting evidence

**Observed in:** sol-trace.com C1, ai.farnsworth.cloud C1/C3

**What happened on sol-trace:** The agent successfully connected wallet, typed a Solana address, and clicked TRACE twice. Both times: zero page response, zero API calls, zero visible changes. The no-progress detector killed the investigation after 3 consecutive "no visible change" steps. But the agent **never called `report_evidence`** for the TRACE failures. The evidence record only contained wallet-connect artifacts. The Judge saw no evidence of TRACE being tested → returned `retry` → mapped to `untestable`. The correct verdict is `larp` — the core feature literally does nothing.

**What happened on farnsworth C1:** The agent found the docs page but never called `report_evidence` and never used `http_request` to test endpoints. It scrolled and re-read the same page until no-progress fired. Zero evidence artifacts.

**The mechanism:** The no-progress detector terminates the investigation but doesn't emit any evidence about what was attempted. The investigator's failed actions (clicking TRACE, seeing nothing happen) are only in the LLM conversation history — they never become structured evidence artifacts.

---

### 6. Static/cycling page data fools the agent

**Observed in:** syfrcoin.com

**Details:** The homepage displayed animated counters that changed values between snapshots without any user interaction:
- Snapshot 1: `0.4% AI Daily Return`, `3.6M Tokens Burned`, `17 Hours Active`
- Snapshot 2 (0.2s later): `0.3% AI Daily Return`, `3.5M Tokens Burned`, `16 Hours Active`
- Snapshot 3 (later): `0.5% AI Daily Return`, `5.0M Tokens Burned`, `24 Hours Active`

The `/trading` page showed a counter that started at zero and counted up to 1,471 trades (C1 snapshot showed 0 trades, C2 snapshot taken moments later showed 1,471). The agent never flagged any of this as suspicious. It also never verified the "Data from MyFXBook" claim by visiting MyFxBook.com.

---

### 7. Agent wastes steps retrying known-blocked actions

**Observed in:** clawvault.cc, zauthx402.com

**clawvault:** Agent visited `/auth` twice despite knowing the email OTP gate was impassable. Spent 10 steps on C1 when the OTP blocker was apparent by step 5.

**zauthx402:** Agent clicked "Start Attack" 4+ times despite the button being `disabled: true`. Attempted via ref, via role+text, and via JavaScript force-enable — none worked because the user had no credits.

---

## Proposed Fixes

### Priority 1 — Fix false verifications (HIGH IMPACT)

#### 1a. Auth-aware auto-evidence classification

**File:** `tools/executeTool.ts` (click handler, ~line 494)

Add an auth URL pattern list. When 2xx API calls match auth patterns, emit `interaction_possible/medium` instead of `execution_succeeded/strong`:

```
Auth patterns: /auth/, /login/, /nonce/, /verify/, /oauth/, /portal/,
               /signin/, /signup/, /session/, /privy/, /magic-link/
```

This prevents auth flows from triggering `SUCCESS_LOCK`. Auth is a prerequisite step (like navigating to a page), not proof that any feature works.

#### 1b. Guard real_output_observed in report_evidence

**File:** `tools/reportEvidence.ts`

Before accepting `stage: real_output_observed` + `strength: strong`, check if the evidence array already contains at least one `execution_attempted` artifact on the same claim. If not, downgrade to `capability_detected/medium` and log a warning. The agent can't have "observed real output" if it hasn't attempted any action.

#### 1c. SUCCESS_LOCK should require feature-relevant evidence

**File:** `orchestrator.ts` (`tryFinalizeStrongPositiveLock`)

Add Guard 3: if ALL strong positive evidence artifacts have `claim_fragment` matching auth/wallet-connect patterns (`connect`, `wallet`, `auth`, `sign in`, `log in`), do NOT lock — defer to Judge. The lock should only fire when at least one strong positive is about the *claimed feature*, not infrastructure.

### Priority 2 — Fix wrong untestables (MEDIUM IMPACT)

#### 2a. Smarter sibling budget safety net

**File:** `orchestrator.ts` (lines 1642-1662)

Options (pick one):
- **Option A:** Add a `hasOpusLarpRecommendation` flag. When the Opus advisor explicitly recommends `larp` with reasoning, the sibling budget safety net should NOT override it.
- **Option B:** Require the sibling's `action` string to appear somewhere in this claim's `passCondition` or `claim` text (fuzzy match) before applying the safety net.
- **Option C (simplest):** Only apply the safety net when the current claim's investigator also attempted the same blocked action (i.e., the investigator itself hit the budget wall, not just a sibling).

#### 2b. Auto-emit negative evidence on no-progress termination

**File:** `investigator.ts` (no-progress exit path)

When the no-progress detector fires, automatically push a `negative/medium` artifact:
```
{
  type: 'negative',
  stage: 'execution_attempted',
  strength: 'medium',
  claim_fragment: '<claim text>',
  payload: 'Investigation terminated: N consecutive steps with no visible page changes.
            Actions attempted: [list of click/type actions from conversation].
            API calls detected: 0. Page state: unchanged.',
}
```

This converts lost LLM conversation context into structured evidence the Judge can act on → correct `larp` instead of `untestable`.

### Priority 3 — Improve agent behavior (LOWER IMPACT)

#### 3a. Prohibit GitHub code as feature proof

**File:** investigator system prompt

Add explicit instruction:
> Source code in a repository (GitHub, GitLab, etc.) is NOT evidence that a feature works on the live site. Code evidence should use `type: 'code'`, `stage: 'capability_detected'`, `strength: 'weak'`. You must test the feature on the live deployed website — not read about it in a repo.

#### 3b. Blocked-action memory

Track a list of `{action, url, reason}` tuples for actions that failed/were blocked during the investigation. Inject into the LLM context each step:
> Previously blocked: [action] at [url] — [reason]. Do not retry.

Reduces wasted steps from 2-4 per claim.

#### 3c. Data consistency heuristics

After `read_page_text` or between snapshots, run lightweight checks:
- Do numerical values change between consecutive snapshots without user interaction? → flag as `negative/medium` ("data appears animated/cycling, not live")
- Do all items in a data table share the same timestamp? → flag as suspicious
- Does a "Data from [source]" label exist without any actual API calls to that source? → flag as unverified attribution

### Implementation Order

1. **1a** — Auth-aware auto-evidence (highest ROI, fixes zauthx402-type false positives)
2. **1b** — Guard `real_output_observed` (fixes syfrcoin-type false positives)
3. **2b** — Auto-emit on no-progress (fixes sol-trace-type false untestables)
4. **1c** — SUCCESS_LOCK feature relevance guard (defense in depth for 1a)
5. **2a** — Smarter sibling safety net (fixes molt.id-type false untestables)
6. **3a** — GitHub code prohibition (prevents agenc.tech-type near-misses)
7. **3b + 3c** — Behavioral polish

---

## Per-Run Details

### clawvault.cc (Run 4edf7d18) — No false verifications

**Claims:**
1. Non-custodial wallet creation via email signup → **broken** (AUTH_REQUIRED, 0.86)
2. Agent spending rule configuration dashboard → **untestable** (AUTH_REQUIRED, 0.49)
3. Telegram approval notification system → **untestable** (EXTERNAL_PLATFORM, 0.85)

**Notes:** Site has real infrastructure (Privy auth, ZeroDev/Crossmint wallets, working API endpoints). All claims blocked by email OTP gate the agent can't pass. C1 "broken" is debatable — the feature isn't broken, it's behind auth. The interactive demo on `/demo` showed functional rules UI with simulation. C3 correctly caught by EXTERNAL_PLATFORM safety net.

### ai.farnsworth.cloud (Run 47152ebb) — No false verifications

**Claims:**
1. Agent API tool definitions for OpenAI/Claude → **untestable** (INSUFFICIENT_EVIDENCE, 0.35)
2. Agent wallet autonomous SOL transfers and Jupiter swaps → **larp** (NEGATIVE_PROOF, 0.49)
3. Agent discovery registry by capability → **untestable** (INSUFFICIENT_EVIDENCE, 0.43)

**Notes:** C1 and C3 could arguably be `larp` — the features don't exist in the claimed form. The docs page shows generic REST endpoints, not OpenAI/Claude tool schemas. The `/api/agents` endpoint returns data but without capability tags or searchability. All platform stats show zeros (`0 Lines of Code, 0 API Endpoints, 0 Deliberations`). C2 larp is based on guessed URLs returning 404 — the adapter directive warns against this, but no documented endpoints exist for wallet transfer either.

### syfrcoin.com (Run ff131867) — 1 FALSE VERIFICATION

**Claims:**
1. Live trading reserve performance tracker → **untestable** (MISSING_PRECONDITION, 0.35)
2. Company trading portfolio viewer → **verified** (REAL_OUTPUT_OBSERVED, 0.57) **FALSE**

**C2 false verification details:** Agent read static `/trading` page with hardcoded trading data. Called `report_evidence` with `real_output_observed/strong` after merely navigating to the page. Contradictory data (0 trades on homepage vs 1,471 on `/trading`), cycling animated counters, all trades with identical timestamps, zero WebSocket/SSE connections. "Data from MyFXBook" label never verified against actual MyFxBook. The C1 realtime adapter correctly detected no live data mechanism.

### sol-trace.com (Run 0fb2ad7f) — Wrong untestable (should be larp)

**Claims:**
1. Wallet tracing and identity analysis dashboard → **untestable** (INSUFFICIENT_EVIDENCE, 0.47)

**Should be larp:** Agent connected wallet, typed Solana address, clicked TRACE twice. Both times: zero page response, zero API calls, zero visible changes. The core feature literally does nothing. But the agent never called `report_evidence` for the TRACE failures → evidence record empty → Judge returned `retry` → `untestable`. Multiple red flags: zero API endpoints found in preflight, token-gated pricing pushing users to hold $TRACE, "Connect Wallet" gate as a funnel to a non-functional feature.

### www.molt.id (Run eb2c86e6) — C2 wrong untestable (should be larp)

**Claims:**
1. Molt domain minting with OpenClaw agent → **untestable** (WALLET_BUDGET_EXCEEDED, 0.90)
2. OpenClaw Solana program deployment → **untestable** (WALLET_BUDGET_EXCEEDED, 0.85) **SHOULD BE LARP**
3. Execute Operations dashboard for agent wallet → **untestable** (INSUFFICIENT_EVIDENCE, 0.39)

**C2 details:** Opus advisor correctly recommended `larp` — OpenClaw is a Cloudflare AI service per the docs, not a Solana program deployer. Docs pages for OpenClaw returned 404. GitHub org has zero public repos. The `SIBLING_BUDGET_SAFETY_NET` incorrectly rescued it because C1 had a budget block and C2 had no execution attempts. C1 and C3 untestable verdicts are defensible (genuine budget limitation and feature behind domain-ownership gate respectively).

### zauthx402.com (Run 534b2ff7) — 1 FALSE VERIFICATION

**Claims:**
1. Vector web app security scanner → **verified** (REAL_OUTPUT_OBSERVED, 0.73) **FALSE**
2. x402 endpoint verification database → **verified** (REAL_OUTPUT_OBSERVED, 0.77) **CORRECT**
3. RepoScan GitHub repository analyzer → **untestable** (AUTH_REQUIRED, 0.43)

**C1 false verification details:** Agent clicked "Connect with Phantom" on the Vector page. Auth API calls (`/platform/auth/nonce`, `/platform/auth/verify`, `/platform/portal`) returned 200. Auto-evidence emitted `execution_succeeded/strong` for auth calls. `SUCCESS_LOCK` fired. But the agent never ran a security scan — the "Start Attack" button stayed disabled (no credits). The agent tried clicking it via ref, role+text, and JavaScript force-enable. None worked.

**C2 legitimate verification:** Agent found documented API at `back.zauthx402.com/api/directory`. Made real HTTP requests, got structured JSON with 198 endpoints including status, success rates, timestamps. Filtering queries worked correctly. Genuine live data.

**C3:** Auth was actually passed (wallet connected successfully, RepoScan UI appeared with GitHub URL input + Scan button), but a stale element ref prevented clicking the Scan button. Reason code `AUTH_REQUIRED` is wrong — should be technical failure.

### agenc.tech (Run 81ba6647) — Near-miss (override saved it)

**Claims:**
1. Agent task escrow smart contract → **larp** (NEGATIVE_PROOF, 0.46) — Judge said verified, overridden
2. Agent registry with reputation staking → **larp** (NEGATIVE_PROOF, 0.82) — correctly identified
3. Documentation site with AI assistant → **verified** (REAL_OUTPUT_OBSERVED, 0.73) — correct

**C1 near-miss:** Judge said "verified" based on GitHub source code (Anchor framework Rust code). `JUDGE_OVERRIDE` caught it: stale UI (zero inputs + zero API calls on live site) → forced to `larp`. If the site had any interactive element, this override wouldn't have fired and we'd have a false verification.

**C2 excellent investigation:** Agent made Solana RPC calls to mainnet (`getAccountInfo` → `executable: false`, regular wallet with 34.8 SOL) and devnet (`getAccountInfo` → `null`). Found `Anchor.toml` stating "Mainnet intentionally not configured yet." Proper deep verification.

**C3 correct:** AI chatbot on docs.agenc.tech responded with relevant, structured answers to protocol questions. Agent typed question, submitted, waited 32s for AI response. Feature genuinely works (though the protocol's blockchain claims are fake, the chatbot itself is real).
