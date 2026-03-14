# Browser Agent — Full Flow Explained

> **Who is this for?** Anyone who wants to understand how the browser agent works, even without coding experience. Think of the browser agent as a detective that opens a website in a real browser and checks if the claims a crypto project makes are true or not.

---

## The Big Picture (30-second version)

```
Token scan request comes in
        │
        ▼
Stages 1+2: Get token info + Extract claims from Twitter
        │
        ▼
Stage 3: BROWSER AGENT ← this document explains this part
        │
        ▼
Each claim gets a verdict: ✅ verified, 🔧 broken, 🚫 larp, ⚠️ untestable, ❓ inconclusive
```

---

## How a Claim Gets Its Verdict

The browser agent takes a list of claims (like "the website has a working swap feature") and checks each one. Here's every path a claim can take:

```
┌─────────────────────────────────────────────────────────────────────────┐
│                        BROWSER AGENT STARTS                             │
│                                                                         │
│  Input: website URL + list of claims to verify                          │
│  Example claim: "Users can swap tokens on the platform"                 │
└────────────────────────────────┬────────────────────────────────────────┘
                                 │
                                 ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    STEP 1: SETUP (runs once)                            │
│                                                                         │
│  • Open a real Chromium browser                                         │
│  • If any claim needs a crypto wallet → fund a test wallet              │
│  • Visit the website once to do a "preflight check"                     │
│    (a quick scan of the page before doing anything)                     │
└────────────────────────────────┬────────────────────────────────────────┘
                                 │
                                 ▼
                    ┌────────────────────────┐
                    │ Is the site blocked by │
                    │ Cloudflare protection? │
                    └─────────┬──────────────┘
                         YES  │  NO
                    ┌─────────┘  └──────────┐
                    ▼                        ▼
        ┌──────────────────┐    ┌─────────────────────────────────┐
        │ ⚠️ ALL CLAIMS:   │    │ Did wallet funding fail?        │
        │ "untestable"     │    │ (only matters for wallet claims)│
        │                  │    └──────────┬──────────────────────┘
        │ We can't even    │          YES  │  NO
        │ load the site,   │    ┌──────────┘  └──────────┐
        │ so we can't      │    ▼                        ▼
        │ test anything.   │  ┌─────────────────┐   ┌──────────────────┐
        │                  │  │ Wallet-only     │   │ Process each     │
        │ DETERMINISTIC    │  │ claims →        │   │ claim in         │
        │ EXIT #1          │  │ ❓ inconclusive │   │ PARALLEL...      │
        └──────────────────┘  │                 │   └────────┬─────────┘
                              │ DETERMINISTIC   │            │
                              │ EXIT #2         │            │
                              └─────────────────┘            │
                                                             ▼
                              ══════════════════════════════════════
                              ║  FOR EACH CLAIM (runs in parallel) ║
                              ══════════════════════════════════════
                                                          │
                                                          ▼
┌──────────────────────────────────────────────────────────────────────────┐
│                    STEP 2: CLASSIFY THE CLAIM                            │
│                                                                          │
│  What KIND of claim is this? Assign one or more "lanes":                 │
│                                                                          │
│  🌐 API lane         → "the site has a working API / backend"            │
│  📡 Realtime lane    → "the site has live data / WebSocket feeds"        │
│  🖱️ UI lane          → "the site has interactive buttons / forms"        │
│  👛 Wallet-connect   → "the site connects to a crypto wallet" (read)     │
│  💸 Wallet-transact  → "the site does swaps / transactions / launches"   │
│  🌍 External-platform → "feature is on Discord / Telegram / mobile app"  │
│                                                                          │
│  The lane decides what MINIMUM EVIDENCE we need later.                   │
└────────────────────────────────┬─────────────────────────────────────────┘
                                 │
                                 ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    STEP 3: NAVIGATE TO THE SITE                        │
│                                                                        │
│  • Open the website URL in the browser                                 │
│  • Take a screenshot + read the page structure                         │
│  • Run "preflight" — a quick automated scan that checks:               │
│    ├─ What tech is the site built with? (React, Vue, Next.js, etc.)   │
│    ├─ Does the site have navigation links?                             │
│    ├─ Does it have login/wallet buttons?                               │
│    └─ Does it have API endpoints? (probes /api, /graphql, etc.)       │
└────────────────────────────────┬────────────────────────────────────────┘
                                 │
                                 ▼
                    ┌────────────────────────┐
                    │  STUCK LOADING CHECK   │
                    │                        │
                    │  Is the page an SPA    │
                    │  (React, Vue, etc.)    │
                    │  that never finished   │
                    │  loading? (loading     │
                    │  spinner still showing │
                    │  + ≤2 interactive      │
                    │  elements)             │
                    └─────────┬──────────────┘
                         YES  │  NO
                    ┌─────────┘  └──────────────────────────────┐
                    ▼                                            │
        ┌──────────────────────┐                                │
        │ 🔧 BROKEN             │                                │
        │                      │                                │
        │ The site's code is   │                                │
        │ deployed but the app │                                │
        │ never renders. A     │                                │
        │ 4-second recheck     │                                │
        │ confirms it's stuck. │                                │
        │                      │                                │
        │ Reason:              │                                │
        │ SITE_LOAD_STALLED    │                                │
        │                      │                                │
        │ DETERMINISTIC        │                                │
        │ EXIT #3              │                                │
        └──────────────────────┘                                │
                                                                ▼
                    ┌────────────────────────┐
                    │  STALE UI CHECK        │
                    │                        │
                    │  Is the page basically │
                    │  empty / dead?          │
                    │  (no inputs, no buttons,│
                    │  no API calls, no       │
                    │  endpoints detected)    │
                    └─────────┬──────────────┘
                         YES  │  NO
                    ┌─────────┘  └──────────────────────────────┐
                    ▼                                            │
        ┌──────────────────────┐                                │
        │ 🚫 Strong evidence   │                                │
        │ of a dead site.      │                                │
        │                      │                                │
        │ Skip straight to     │                                │
        │ the Judge with       │                                │
        │ negative evidence.   │                                │
        │                      │                                │
        │ DETERMINISTIC        │                                │
        │ EXIT #4              │                                │
        └──────────────────────┘                                │
                                                                ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    STEP 4: PICK AN ADAPTER (optional)                  │
│                                                                        │
│  Some claims match a specialized "adapter" — a preset playbook:        │
│                                                                        │
│  🚀 Launchpad adapter  → claim about token launching                   │
│     "You MUST attempt the launch flow and verify on-chain"             │
│                                                                        │
│  📡 Realtime adapter   → claim about live feeds, streams               │
│     "You MUST observe over time and confirm data actually changes"     │
│                                                                        │
│  🔑 Token-auth adapter → claim about APIs with auth                    │
│     "Find API docs first, then probe real endpoints with real data"    │
│                                                                        │
│  If no adapter matches → use the general approach.                     │
└────────────────────────────────┬────────────────────────────────────────┘
                                 │
                                 ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    STEP 5: STRATEGIST (AI Planning)                    │
│                                                                        │
│  🧠 An AI (Claude Sonnet) looks at:                                    │
│     • The screenshot of the website                                    │
│     • The preflight report                                             │
│     • The specific claim to verify                                     │
│                                                                        │
│  It produces a PLAN: "Here's what the Investigator should do..."       │
│  Example: "Click the Swap tab, try entering an amount, check if       │
│  the transaction goes through."                                        │
│                                                                        │
│  (Can be skipped via config — then raw preflight is used instead)      │
└────────────────────────────────┬────────────────────────────────────────┘
                                 │
                                 ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    STEP 6: INVESTIGATOR (AI + Browser)                 │
│                                                                        │
│  🔍 This is the main workhorse. An AI (Claude Sonnet) drives a real   │
│  browser using TOOLS:                                                  │
│                                                                        │
│  Navigation:     click, type_text, scroll_down, goto_url              │
│  Reading:        read_page_text, snapshot_interactive                  │
│  Technical:      http_request, run_javascript, open_tab, wait         │
│  UI:             dismiss_overlay, fill_form, upload_file              │
│  Wallet:         connect_wallet, get_wallet_balance, swap_tokens,     │
│                  verify_transaction, fetch_token_address              │
│  Reporting:      report_evidence, stop_investigation                  │
│  Declarations:   declare_untestable, declare_credential_blocked,      │
│                  declare_budget_limited                                │
│                                                                        │
│  The Investigator clicks around, fills forms, makes API calls, and    │
│  reports what it finds as "evidence artifacts":                        │
│                                                                        │
│  Evidence types:                                                       │
│  ✅ execution_succeeded  → "I did the thing and it worked"             │
│  ✅ real_output_observed → "I saw real data, not placeholder"          │
│  ⚠️ interaction_possible → "The button exists but I can't prove more" │
│  🔄 execution_attempted  → "I tried but result was unclear"            │
│  ❌ negative_proof       → "I found evidence this is fake/broken"      │
│                                                                        │
│  Each artifact has a STRENGTH: strong, medium, or weak                │
│                                                                        │
│  If the Investigator gets stuck, it can:                               │
│  • Get an "Opus Input Unlock" → Opus helps fill tricky forms           │
│  • Use deterministic input gate resolution for common input types      │
└────────────────────────────────┬────────────────────────────────────────┘
                                 │
                                 ▼
                    ┌────────────────────────┐
                    │   SUCCESS LOCK CHECK   │
                    │                        │
                    │  Did the Investigator  │
                    │  find STRONG POSITIVE  │
                    │  proof AND no negative │
                    │  evidence competing?   │
                    └─────────┬──────────────┘
                         YES  │  NO
                    ┌─────────┘  └──────────────────────────────┐
                    ▼                                            │
        ┌──────────────────────┐                                │
        │ ✅ VERIFIED           │                                │
        │                      │                                │
        │ We have rock-solid   │                                │
        │ proof this works.    │                                │
        │ No need for a Judge. │                                │
        │                      │                                │
        │ DETERMINISTIC        │                                │
        │ EXIT #5              │                                │
        └──────────────────────┘                                │
                                                                ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    STEP 7: EVIDENCE GATE                               │
│                                                                        │
│  🚧 Before the Judge can decide, we check:                             │
│  "Did the Investigator gather ENOUGH evidence for this type of claim?" │
│                                                                        │
│  Minimum requirements by lane:                                         │
│                                                                        │
│  🌐 API lane:                                                          │
│     • At least 1 HTTP request attempted                                │
│     • At least 1 API-related evidence artifact                         │
│                                                                        │
│  🖱️ UI lane:                                                           │
│     • At least 1 UI interaction attempted                              │
│     • At least 1 execution artifact (attempted/succeeded/real output)  │
│                                                                        │
│  📡 Realtime lane:                                                     │
│     • At least 10 seconds of observation time                          │
│     • At least 1 WebSocket/realtime connection probe                   │
│     • OR strong realtime proof already                                 │
│                                                                        │
│  If evidence is strong negative → gate passes immediately              │
│  (we already have proof it's fake, no need for more)                   │
└────────────────────────────────┬────────────────────────────────────────┘
                                 │
                        GATE MET │  GATE NOT MET
                    ┌────────────┘  └──────────────────────────────┐
                    │                                               │
                    │          If strong positive evidence exists,  │
                    │          proceed to Judge anyway.             │
                    │          Otherwise → ⚠️ untestable            │
                    │          (with detail on what was missing).   │
                    │          DETERMINISTIC EXIT #6                │
                    │                                               │
                    ▼◄──────────────────────────────────────────────┘
          ┌──────────────────────┐
          │ FAST PATH CHECKS     │
          │                      │
          │ Before calling the   │
          │ Judge, check for     │
          │ obvious outcomes:    │
          └─────────┬────────────┘
                    │
        ┌───────────┼───────────────────────┐
        │           │                       │
        ▼           ▼                       ▼
  ┌────────────┐ ┌────────────────┐ ┌──────────────────┐
  │ Strong     │ │ ≥3 negative   │ │ Cost cap hit?    │
  │ negative   │ │ artifacts,    │ │ (spent > $1.00   │
  │ proof?     │ │ no positives? │ │  on this run)    │
  │            │ │               │ │                  │
  │ 🚫 → larp  │ │ 🚫 → larp     │ │ ⚠️ → untestable  │
  │            │ │               │ │                  │
  │ EXIT #7   │ │ EXIT #8       │ │ EXIT #9          │
  └────────────┘ └────────────────┘ └──────────────────┘
        │               │                    │
        └───────────────┼────────────────────┘
                        │ (none of the above)
                        ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    STEP 8: JUDGE (AI Verdict)                          │
│                                                                        │
│  ⚖️ An AI (Claude Sonnet) reviews ALL evidence and decides:            │
│                                                                        │
│  Possible verdicts:                                                    │
│  ✅ verified            → "The evidence proves this claim is real"     │
│  🔧 broken              → "Real infrastructure exists but doesn't     │
│                           work" (loading spinners, 429/500 errors)    │
│  🚫 larp                → "Feature doesn't exist or is a static       │
│                           mockup" (no real backend, fake content)     │
│  ⚠️ untestable          → "We couldn't properly test this"            │
│  🌐 site_not_functioning → "The entire site is down or unreachable"   │
│  ❓ inconclusive         → "Evidence is mixed / can't decide"         │
│  🔄 retry               → "I need more investigation" (one retry      │
│                           allowed — intermediate, not a final status) │
│                                                                        │
│  The Judge also provides:                                              │
│  • confidence score (0.0 to 1.0)                                       │
│  • reason code (e.g., NEGATIVE_PROOF, INSUFFICIENT_EVIDENCE)          │
│  • text explanation of the verdict                                     │
└────────────────────────────────┬────────────────────────────────────────┘
                                 │
                        ┌────────┴───────────┐
                        │                    │
                  verdict given         "retry" verdict
                        │                    │
                        │                    ▼
                        │         ┌──────────────────────┐
                        │         │ Run Investigator     │
                        │         │ AGAIN with more      │
                        │         │ steps, then call     │
                        │         │ the Judge one final  │
                        │         │ time (MUST decide    │
                        │         │ now, no more retries)│
                        │         └──────────┬───────────┘
                        │                    │
                        ▼                    ▼
                ┌─────────────────────────────────────┐
                │          CLAIM VERDICT SET          │
                └─────────────────┬───────────────────┘
                                  │
                                  ▼
                ══════════════════════════════════
                ║  END OF PER-CLAIM PROCESSING   ║
                ══════════════════════════════════
                                  │
                                  ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    STEP 9: POST-PROCESSING (all claims)                │
│                                                                        │
│  After ALL claims have been processed:                                 │
│                                                                        │
│  1. 💰 DRAIN DETECTION                                                 │
│     During investigation, we monitor the test wallet balance.          │
│     If SOL or tokens disappear (beyond what we approved spending),     │
│     the site is a DRAINER (stealing funds).                            │
│     → ALL claims immediately become 🚫 larp (confirmed drainer)       │
│     → EXIT #10                                                         │
│                                                                        │
│  2. 🔗 DEPENDENCY-AWARE VERDICTS                                       │
│     Some claims depend on each other. Example:                         │
│     • Claim A: "Site has a working API" → 🚫 larp (API returns 404)   │
│     • Claim B: "Site shows live data" → ⚠️ untestable                  │
│     If Claim B needs the API (from Claim A) to work, and Claim A      │
│     proved the API is broken, then Claim B gets upgraded:              │
│     → ⚠️ untestable becomes 🚫 larp (we know why it failed)          │
│                                                                        │
└────────────────────────────────┬────────────────────────────────────────┘
                                 │
                                 ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                        FINAL OUTPUT                                    │
│                                                                        │
│  Returns for each claim:                                               │
│  • status: verified / broken / larp / untestable / inconclusive        │
│  • evidence: what was found                                            │
│  • confidence: 0.0 – 1.0                                               │
│  • reasonCode: why this verdict was chosen                             │
│  • cost: how much LLM usage this claim consumed                        │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## Summary of All Deterministic Exits

"Deterministic" means the system makes a decision **without asking AI** — it's based on hard rules, not judgment. This table covers the main pipeline exits. For the full list of all overrides (including Judge retry guardrails, post-Judge verdict corrections, data-dependency downgrades, and the finalizeClaim wrapper), see [browser-agent-mechanics.md](browser-agent-mechanics.md#6-all-overrides-that-change-the-final-result).

| #   | Name                            | When it triggers                                                                                                   | Result                                         | Why it exists                                                                                     |
| --- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 1   | **Cloudflare block**            | Site shows "Just a moment..." challenge page                                                                       | ⚠️ All claims untestable                        | We can't even load the site — no point trying                                                     |
| 2   | **Wallet funding failed**       | Couldn't fund the test wallet + all claims need wallet                                                             | ❓ All wallet claims inconclusive               | Can't test wallet features without money                                                          |
| 3   | **Stuck loading**               | SPA framework detected but page never renders (loading spinner persists after 4s recheck, ≤2 interactive elements) | 🔧 Broken (`SITE_LOAD_STALLED`)                 | The site's code is deployed but the app never hydrated — no point investigating a loading spinner |
| 4   | **Stale/dead site**             | Page has zero inputs, zero buttons, zero API calls, zero endpoints                                                 | 🚫 Strong negative evidence injected            | Empty page = nothing to verify                                                                    |
| 5   | **Success lock**                | Investigator found rock-solid positive proof + zero negatives                                                      | ✅ Verified (skip Judge)                        | No ambiguity — save time and money                                                                |
| 6   | **Evidence gate unmet**         | Investigator didn't gather enough evidence for the claim's lane(s) and no strong positive proof exists             | ⚠️ Untestable (with detail on what was missing) | Can't judge a claim without the right kind of evidence                                            |
| 7   | **Strong negative proof**       | Investigator found strong proof it's fake                                                                          | 🚫 Larp                                         | Clear evidence of fakeness                                                                        |
| 8   | **Conclusive negative pattern** | 3+ negative artifacts with no positives                                                                            | 🚫 Larp                                         | Overwhelming negative evidence                                                                    |
| 9   | **Cost hard cap**               | Run spent over $1.00 in LLM costs                                                                                  | ⚠️ Remaining claims untestable                  | Budget protection                                                                                 |
| 10  | **Drain detected**              | Test wallet lost funds unexpectedly                                                                                | 🚫 ALL claims become larp (drainer)             | Site is stealing money — everything is fake                                                       |
| 11  | **Producer path broken**        | Claim needs real data, but data source is confirmed broken                                                         | 🚫 Larp                                         | API/data source is 404 — feature can't work                                                       |
| 12  | **Dependency graph**            | Claim is untestable BUT another claim proved shared dependency broken                                              | 🚫 Upgraded to larp                             | If Claim A proved the API is broken, Claim B that needs the same API is also broken               |

---

## The Three AI Agents Explained

```
┌──────────────────────┐
│     STRATEGIST       │     🧠 "The Planner"
│                      │
│  Looks at the site   │     Sees: screenshot, page structure, preflight report
│  and makes a plan.   │     Produces: step-by-step investigation plan
│                      │     Model: Claude Sonnet (fast, cheap)
│  "Go to the Swap     │     Can be skipped via config
│   tab, try entering  │
│   an amount..."      │
└──────────┬───────────┘
           │ plan
           ▼
┌──────────────────────┐
│    INVESTIGATOR      │     🔍 "The Detective"
│                      │
│  Actually drives     │     Sees: strategy + page + tools
│  the browser.        │     Produces: evidence artifacts
│  Clicks, types,      │     Model: Claude Sonnet (main)
│  reads, probes.      │     Has 19 tools (click, type, API calls, etc.)
│                      │     Opus used only for Input Unlock (tricky forms)
│  Reports evidence    │
│  of what it finds.   │
└──────────┬───────────┘
           │ evidence
           ▼
┌──────────────────────┐
│       JUDGE          │     ⚖️ "The Jury"
│                      │
│  Reviews all the     │     Sees: all evidence + screenshot + page
│  evidence and makes  │     Produces: final verdict + confidence + reason
│  the final call.     │     Model: Claude Sonnet
│                      │     Can request ONE retry (more investigation)
│  "Based on the       │
│   evidence, this     │
│   claim is LARP."    │
└──────────────────────┘
```

---

## Evidence Gate — The Quality Filter

Before the Judge can make a verdict, the evidence must pass a minimum quality bar. This prevents the Judge from making decisions based on "I didn't really try."

```
                    Evidence collected
                           │
                           ▼
                ┌─────────────────────┐
                │   EVIDENCE GATE     │
                │                     │
                │  "Is there enough   │
                │   evidence for the  │
                │   Judge to decide?" │
                └─────────┬───────────┘
                          │
         ┌────────────────┼────────────────┐
         │                │                │
    API claim        UI claim       Realtime claim
         │                │                │
    Need:            Need:           Need:
    ≥1 HTTP req      ≥1 UI click     ≥10s observation
    + API evidence   + execution     + ≥1 connection
                      evidence        probe
         │                │                │
         └────────────────┼────────────────┘
                          │
               ┌──────────┴──────────┐
               │                     │
          MET ✅                  NOT MET ❌
               │                     │
          Go to Judge         Proceed to verdict
                              handling (lock, fast
                              paths, or untestable)
```

---

## Cost Governance — Budget Protection

```
                    LLM cost accumulating...
                           │
              $0.00 ───────┼──────── $0.75 ──────── $1.00
                           │           │                │
                      Normal mode   SOFT CAP         HARD CAP
                           │           │                │
                           │     Disable Opus       STOP everything
                           │     Input Unlock       Remaining claims
                           │     Disable retries    → untestable
                           │
```

---

## Adapters — Specialized Playbooks

Some claims trigger a specialized "adapter" that provides extra guidance:

| Adapter               | Triggers on                                       | What it adds                                                                                      |
| --------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 🚀 **Launchpad**       | "launch token", "mint token", "launchpad"         | MUST attempt the full launch flow + verify on-chain. Judge requires tx confirmation.              |
| 📡 **Realtime feed**   | "live", "stream", "feed", "activity"              | MUST observe over time and confirm data changes. Judge requires observed data change.             |
| 🔑 **Token-auth API**  | "API", "oauth", "auth", "bearer"                  | MUST find API docs first, then probe real endpoints. Verify response bodies have real data.       |
| 💸 **Wallet-transact** | wallet transaction claims with insufficient funds | Forces immediate `declare_budget_limited` when wallet funds are insufficient for the transaction. |

