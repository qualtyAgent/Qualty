# Multi-Agent Architecture for LarpScan

## Context

LarpScan currently runs a linear pipeline hardcoded in `index.ts`. The goal is to restructure it into a clean agent-based system with four agents and a deterministic orchestrator, so the codebase is organized, each agent is isolated, and the final output is a structured quality report.

Most of the agent logic **already exists** — this is primarily a restructuring, not a rewrite.

---

## The Pipeline

```
Orchestrator (deterministic, always this order)
│
├─ Wave 0 (parallel)
│   ├─ Metadata Agent  — fetch DexScreener data + domain check
│   └─ X Claims Agent  — fetch tweets, extract claims with Sonnet
│
├─ Wave 1 (needs X claims)
│   └─ Browser Agent   — visit website, test if claims are real
│
└─ Wave 2 (needs everything)
    └─ Summary Agent   — LLM produces structured breakdown + verdict
```

**What each agent does:**

| Agent | Input | Output | Already built? |
|-------|-------|--------|----------------|
| Metadata | token address | Token info + Tier1Result (domain quality) | Yes — `fetchFromDexScreener()` + `runTier1()` |
| X Claims | twitter URL | Claims array with verification instructions | Yes — `analyzeTwitter()` in xCheck.ts |
| Browser | claims + website URL | Per-claim verified/unverified/inconclusive | Yes — `verifyClaims()` in browserAgent.ts (disabled) |
| Summary | all above results | Per-category scores + overall verdict | **New** — needs an LLM prompt |

---

## Architecture Changes

### New files

#### 1. `backend/agents/types.ts` — Agent interface

```ts
// Shared context passed to every agent — built up as agents complete
interface CheckContext {
  address: string;
  chain: string;
  token: Token | null;
  tier1: Tier1Result | null;
  twitter: TwitterAnalysis | null;
  verification: VerificationResult | null;
}

// Standard return type for every agent
interface AgentResult<T> {
  data: T | null;
  error?: string;
  skipped?: boolean;
  skipReason?: string;
  cost?: CostBreakdown;
  durationMs: number;
}

// Every agent implements this
interface Agent<T> {
  name: string;
  canRun(ctx: CheckContext): boolean;
  run(ctx: CheckContext, log: LogFn): Promise<AgentResult<T>>;
}

type LogFn = (agent: string, message: string) => void;
```

#### 2. `backend/agents/metadataAgent.ts` — Wraps DexScreener + domain check

- Calls existing `fetchFromDexScreener()` (stays in index.ts or moves here)
- Calls existing `runTier1()` from domainCheck.ts
- Returns `{ token, tier1 }` bundled together
- `canRun`: always true (first step, no dependencies)

#### 3. `backend/agents/xClaimsAgent.ts` — Wraps twitter analysis

- Calls existing `analyzeTwitter()` from xCheck.ts unchanged
- `canRun`: true if `ctx.token?.twitter` exists

#### 4. `backend/agents/browserAgent.ts` — Wraps claim verification

- Calls existing `verifyClaims()` from browserAgent.ts unchanged
- `canRun`: true if twitter claims exist AND token has a website AND domain check passed
- This re-enables the currently disabled browser verification

#### 5. `backend/agents/summaryAgent.ts` — New LLM summary

Takes all agent results and produces a structured quality breakdown:

```ts
interface SummaryResult {
  overall: { score: number; verdict: string };  // e.g. 7/10, "Likely legitimate"
  categories: {
    domain: { score: number; summary: string };      // Website quality
    claims: { score: number; summary: string };       // What they claim to build
    verification: { score: number; summary: string }; // Did claims check out?
    social: { score: number; summary: string };       // Social presence quality
  };
}
```

- Calls Claude Sonnet/Haiku with a structured prompt containing all prior results
- `canRun`: true if at least token data exists (produces whatever summary it can from available data)
- Model choice: Haiku (cheap, fast) since the input is already structured data, not raw tweets

#### 6. `backend/orchestrator.ts` — Deterministic wave runner

```ts
const WAVES = [
  ["metadata", "xClaims"],   // Wave 0: parallel
  ["browser"],                // Wave 1: needs claims
  ["summary"],                // Wave 2: needs everything
];
```

- Runs waves sequentially, agents within each wave in parallel via `Promise.allSettled`
- Updates `CheckContext` between waves
- Each agent wrapped in its own try/catch — one failing doesn't kill others
- Aggregates costs across all agents

### Files to modify

#### 7. `backend/types.ts` — Add SSEEvent + SummaryResult types

Add typed SSE events so frontend knows which agent is reporting:
```ts
type SSEEvent =
  | { type: "log"; agent: string; message: string }
  | { type: "agent_done"; agent: string; durationMs: number; error?: string }
  | { type: "result"; data: CheckResult }
  | { type: "error"; message: string };
```

Add `SummaryResult` interface. Add `summary: SummaryResult | null` to `CheckResult`.

#### 8. `backend/index.ts` — Replace hardcoded pipeline with orchestrator

Lines 236-277 (the sequential try/catch block) replaced with:
```ts
const result = await runCheck(address, chain, (agent, msg) => send({ type: "log", agent, message: msg }));
send({ type: "result", data: result });
```

`fetchFromDexScreener` and `detectChain` either stay here or move into the metadata agent.

#### 9. `src/api/client.ts` — Handle agent-tagged SSE events

Update SSE reader to pass agent name with log messages.
Add `SummaryResult` type. Add `summary` field to `CheckResult`.

#### 10. `src/App.tsx` + new `src/components/SummaryCard.tsx` — Display summary

New component showing the structured breakdown: overall score + per-category scores with explanations.

### Files that DON'T change

- `backend/domainCheck.ts` — untouched
- `backend/xCheck.ts` — untouched
- `backend/browserAgent.ts` (the existing one) — untouched
- `backend/browser.ts` — untouched
- `src/components/TokenCard.tsx` — untouched
- `src/components/TwitterClaims.tsx` — untouched

---

## What NOT to build yet

- **No Postgres** — results don't need to persist across sessions yet. When needed: save `CheckResult` rows after each check.
- **No Redis queue** — `Promise.allSettled` handles parallelism in-process. When needed: swap direct calls for BullMQ jobs.
- **No worker processes** — everything runs in one Node.js process. When needed: extract agent wrappers into BullMQ workers.
- **No dynamic plugin loading** — hardcoded agent array is fine for 4 agents.
- **No retry logic** — if an agent fails, show the error; user can re-check.

**Migration path when you DO need infrastructure:**
The `Agent<T>` interface makes this clean. Each agent wrapper becomes a queue job. The orchestrator becomes a job scheduler. `CheckContext` becomes a Postgres row. Agent code itself stays identical.

---

## Implementation order

1. Create `backend/agents/types.ts` (interfaces)
2. Create `backend/agents/metadataAgent.ts` (wraps DexScreener + tier1)
3. Create `backend/agents/xClaimsAgent.ts` (wraps analyzeTwitter)
4. Create `backend/agents/browserAgent.ts` (wraps verifyClaims — re-enables it)
5. Create `backend/orchestrator.ts` (wave runner)
6. Rewire `backend/index.ts` to use orchestrator
7. Add typed SSE events to `backend/types.ts`
8. Update `src/api/client.ts` for typed events
9. Create `backend/agents/summaryAgent.ts` (LLM summary prompt)
10. Create `src/components/SummaryCard.tsx` (display scores)
11. Update `src/App.tsx` to render SummaryCard

Steps 1-8 can ship first (same functionality, better structure + browser agent re-enabled).
Steps 9-11 add the new summary feature on top.

## Verification

1. `npm run build` — no TypeScript errors after each step
2. `npm run dev` → paste a token with Twitter → same results as before, but logs tagged with agent names
3. Browser agent now runs: claims get verified/unverified status
4. Summary card shows overall score + per-category breakdown
5. Paste token WITHOUT twitter → X claims agent skipped, browser agent skipped, summary still runs with available data
6. Break SocialData API key → X claims fails gracefully, metadata + domain check still return
