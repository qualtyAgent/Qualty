# Claim Verification Agent — Implementation Plan

## Goal

After extracting X/Twitter claims ("Project claims to do X"), verify them by actually visiting the project's website with a headless browser, connecting a wallet, and testing if the claimed utility exists and works.

## Architecture

```
Claims + Website URL
        ↓
   Playwright (headless browser, warm instance)
        ↓
   Load page + inject burner wallet provider
        ↓
   Extract DOM (buttons, nav, headings, forms)
        ↓
   Single Haiku call: match claims against DOM evidence
        ↓
   If claim needs tx test: heuristic click → capture tx → simulate
        ↓
   Per-claim result: verified / unverified / inconclusive
```

## Key Design Decisions

### DOM heuristics over vision/agent loop

Do NOT use the screenshot → Claude Vision → click → repeat loop. It's 2-4s per step and 3-5 steps = 10-20s wasted.

Instead:
1. Extract all button text, link text, nav items, headings, form labels from the DOM
2. Match claims against DOM content with a single Haiku text call
3. For wallet connection, look for known selectors (`button:has-text("Connect")`, wallet adapter class names)
4. For navigation, match claim keywords to link/button text and click directly

### Parallelize with existing check

Start browser work while claims are still being extracted:

```
Request comes in
  ├─ DexScreener fetch ──────────────────→ token data
  ├─ SocialData + Haiku ─────────────────→ claims
  └─ Playwright: load page + extract DOM ─→ page content
                                              ↓
                              One final Haiku call:
                              "Given these claims + this DOM,
                               which claims have evidence?"
                                              ↓
                                           ~1-2s
```

### Simulation over real transactions

Never execute real transactions by default. Capture the transaction the dApp prepares and simulate it:
- Solana: `connection.simulateTransaction()`
- EVM: Tenderly simulation API

## Three Verification Tiers

### Tier 1: DOM analysis (no wallet) — adds ~1-2s

1. Open page in warm Playwright browser context
2. Wait for page load (SPA hydration)
3. Extract all visible text, nav structure, interactive elements
4. Single Haiku call: "Given these claims and this page content, which claims have visible evidence?"
5. Report per claim: verified (UI exists) / unverified (no evidence) / inconclusive

### Tier 2: Wallet connection — adds ~3-5s

1. Everything from Tier 1
2. Inject wallet provider via `page.evaluateOnNewDocument()`:
   - Solana: fake `window.solana` backed by `@solana/web3.js` Keypair
   - EVM: fake `window.ethereum` backed by `viem` account
3. Auto-connect when dApp requests
4. Check if new UI appears post-connection (some dApps gate content behind wallet)
5. Re-extract DOM and re-evaluate claims

### Tier 3: Transaction simulation — adds ~5-8s

1. Everything from Tier 2
2. Navigate to claimed feature (e.g. "Swap" tab)
3. Fill form with minimum values heuristically
4. When dApp asks wallet to sign transaction, capture it instead of signing
5. Run through simulator:
   - Solana: `simulateTransaction()` via RPC
   - EVM: Tenderly simulate API or `eth_call`
6. Simulation succeeds → contract is real and functional
7. Simulation fails → claim unverified

## Wallet Injection Details

### Solana

```ts
import { Keypair } from "@solana/web3.js";

// Generate burner
const burner = Keypair.generate();

// Inject into page before dApp loads
await page.evaluateOnNewDocument((publicKeyStr) => {
  window.solana = {
    isPhantom: true,
    publicKey: { toString: () => publicKeyStr, toBytes: () => /* ... */ },
    connect: async () => ({ publicKey: window.solana.publicKey }),
    signTransaction: async (tx) => { /* capture tx, don't sign */ },
    signAllTransactions: async (txs) => { /* capture */ },
  };
}, burner.publicKey.toString());
```

### EVM

```ts
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";

const key = generatePrivateKey();
const account = privateKeyToAccount(key);

await page.evaluateOnNewDocument((address) => {
  window.ethereum = {
    isMetaMask: true,
    request: async ({ method, params }) => {
      if (method === "eth_requestAccounts") return [address];
      if (method === "eth_accounts") return [address];
      if (method === "eth_chainId") return "0x2105"; // Base
      if (method === "eth_sendTransaction") { /* capture tx */ }
      // ... handle other methods
    },
    on: () => {},
    removeListener: () => {},
  };
}, account.address);
```

## Safety Rules

- **Fresh burner every check** — never reuse keypairs
- **No real signing by default** — capture and simulate only
- **Reject all approvals** — never sign `approve()`, `setApprovalForAll()`
- **Hard value cap** — if somehow executing, refuse anything above 0.01 SOL / 0.001 ETH
- **Timeout at 10s** — if page doesn't load or dApp doesn't respond, report inconclusive
- **No funds needed for simulation-only mode** (Tier 1 + 2 + simulation)

## Performance Targets

| Tier | Added time (parallel) | Total check time |
|---|---|---|
| Tier 1: DOM only | +1-2s | ~4-5s |
| Tier 2: + wallet | +3-5s | ~6-8s |
| Tier 3: + simulate | +5-8s | ~8-11s |

## OpenClaw Option

OpenClaw (formerly Clawdbot) is an open-source AI agent framework (68k+ GitHub stars) with built-in
Playwright browser automation. Two ways to use it:

**Option A: OpenClaw as browser layer only**
- Use OpenClaw's warm Playwright/CDP browser management
- Bypass their agent loop — use our own DOM extraction + single Haiku call
- Fastest hybrid: their infra, our speed-optimized logic
- Still add custom wallet injection on top

**Option B: Full OpenClaw agent**
- Write a custom AgentSkill for "verify crypto dApp claims"
- OpenClaw handles navigation, screenshots, DOM reading
- Bonus: can expose as Telegram/Discord bot via OpenClaw's messaging interface
- Slower (general-purpose agent loop) but less code to maintain

Tradeoff: Option A is faster, Option B gives Telegram bot support for free.

Docs: https://docs.openclaw.ai/tools/browser
Skills: https://github.com/VoltAgent/awesome-openclaw-skills

## Dependencies to Add

- `playwright` — headless browser (or use OpenClaw's browser layer)
- `@solana/web3.js` — Solana wallet/tx (already have if doing simulation)
- `viem` — EVM wallet/tx (for Base chain support)

## Files to Create

- `src/verify.ts` — main verification orchestrator
- `src/browser.ts` — Playwright browser pool (warm instances)
- `src/wallet-inject.ts` — Solana + EVM provider injection scripts
- `src/simulate.ts` — transaction simulation (Solana RPC + Tenderly)

## Files to Modify

- `src/index.ts` — add verification step after claims extraction, parallelize browser load
- `src/types.ts` — add `ClaimVerification` interface
- `public/check.js` — render verification results per claim
- `public/style.css` — verification status styles

## New Types

```ts
export interface ClaimVerification {
  claim: string;
  status: "verified" | "unverified" | "inconclusive";
  evidence?: string; // what was found (e.g. "Swap UI found on /swap page")
  tier: 1 | 2 | 3; // which tier provided the result
}
```

## Implementation Order

1. `src/browser.ts` — warm Playwright pool
2. `src/wallet-inject.ts` — provider injection for Solana + EVM
3. `src/verify.ts` — Tier 1 (DOM extraction + Haiku matching)
4. Wire into `src/index.ts` with parallel execution
5. Frontend rendering of verification results
6. `src/verify.ts` — Tier 2 (wallet connection + post-connect DOM)
7. `src/simulate.ts` — transaction simulation
8. `src/verify.ts` — Tier 3 (tx capture + simulation)
