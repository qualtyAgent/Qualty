# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev       # Start dev server with tsx (auto-reloads on TS changes)
npm run build     # Compile TypeScript to dist/
npm start         # Run production build from dist/index.js
```

No test runner or linter is configured.

## Architecture

LarpScan is a token website validator. Users paste a token contract address (Solana or Base), the server fetches metadata from DexScreener, and checks whether the linked website is a real domain or junk (social links, link aggregators, free builders).

**Request flow:**

```
Browser (check.js) → GET /api/check/:address → src/index.ts
  1. Detect chain from address format (0x → Base, otherwise Solana)
  2. Fetch token data from DexScreener API (highest-liquidity pair)
  3. Run domain classification via runTier1() from filter.ts
  4. Return { token, tier1 }
```

**Backend (`src/`):**
- `index.ts` — Express server, single API endpoint, DexScreener fetch logic, chain auto-detection
- `filter.ts` — `runTier1()` classifies website domains against hardcoded blocklists. Domains pass as "custom" or "developer", or get rejected as "social", "aggregator", or "free-builder"
- `types.ts` — `Token` and `Tier1Result` interfaces

**Frontend (`public/`):** Vanilla HTML/CSS/JS served as static files. No build step. Dark theme, single-page form with result card rendering.

## Key Details

- DexScreener API: `https://api.dexscreener.com/tokens/v1/{chain}/{address}` — returns array of pairs, we pick highest liquidity
- Chain detection: address starting with `0x` → "base", everything else → "solana"
- Domain blocklists in `filter.ts` are the core business logic — social domains, aggregator domains, free builder suffixes, and developer platform suffixes
- TypeScript strict mode enabled, target ES2022, output to `dist/`
- Server runs on port 3000 (configurable via PORT env var)
