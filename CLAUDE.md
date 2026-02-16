# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Monorepo Structure

This is an **npm workspaces** monorepo with two services:

```
larpscan/
├── package.json          # Root workspace orchestrator
├── frontend/             # React + Vite + Tailwind (port 5173)
│   ├── package.json
│   ├── vite.config.ts
│   ├── tsconfig.json
│   ├── eslint.config.js
│   ├── .prettierrc
│   ├── index.html
│   └── src/
└── backend/              # Express API server (port 3000)
    ├── package.json
    ├── tsconfig.json
    ├── eslint.config.mjs
    └── ... (source files)
```

## Commands

```bash
npm run dev          # Start both servers: Express (3000) + Vite (5173)
npm run server:dev   # Start Express backend only
npm run client:dev   # Start Vite React frontend only
npm run build        # Compile TypeScript backend + Vite React frontend
npm start            # Run production build from dist/index.js
npm run lint         # Lint both frontend and backend
```

ESLint and Prettier are configured per-workspace. Frontend uses React plugins + browser globals. Backend uses Node.js globals.

## Environment Variables

Required in `.env` at the repo root (both optional — X analysis is skipped without them):

- `SOCIALDATA_API_KEY` — SocialData.tools API key for X/Twitter data
- `ANTHROPIC_API_KEY` — Anthropic API key for Claude Sonnet analysis
- `PORT` — Server port (default: 3000)

## Architecture

LarpScan is a Solana token larp detector. Users paste a Solana token contract address, the server fetches metadata from DexScreener (with pump.fun fallback), checks whether the linked website is a real domain or junk, and optionally analyzes the X/Twitter account with Claude Sonnet.

**Request flow:**

```
React App (frontend/src/) → GET /api/check/:address → backend/index.ts
  1. Fetch token data from DexScreener API (Solana, highest-liquidity pair)
  1b. If missing or no social links, fallback to pump.fun API
  2. Run domain classification via runTier1() from domainCheck.ts
  3. If twitter URL exists, run analyzeTwitter() from twitterAgent/
     → SocialData API (profile + tweets) → Claude Sonnet (claim extraction)
  4. Return { token, tier1, twitter } via SSE stream
```

**Backend (`backend/`):** Organized top-to-bottom in execution order within each file.
- `index.ts` — Express server, two API endpoints (main check + browser agent test), SSE helper, DexScreener + pump.fun fetch. Serves `dist/client/` in production.
- `domainCheck.ts` — `runTier1()` classifies website domains against hardcoded blocklists. Domains pass as "custom" or "developer", or get rejected as "social", "aggregator", or "free-builder"
- `twitterAgent/` — `analyzeTwitter()` fetches X profile + tweets from SocialData API, sends to Claude Sonnet for structured claim extraction, returns claims with verification instructions. Split into: config, types, utils, socialData, scoring, prompt, index
- `types.ts` — `Token`, `TwitterAnalysis`, `VerifyClaim`, `VerificationResult` interfaces
- `browser.ts` — Playwright browser singleton (lazy-launched Chromium, shared across agents)
- `browserAgent/` — Multi-agent browser verification (Strategist → Investigator → Judge). Uses aria snapshots for page understanding and role-based element targeting. Only used by the test-verify endpoint.

**Frontend (`frontend/src/`):** React + Vite + Tailwind CSS v4. Dark theme with pulsating brand-colored gradient spheres, styled after stream-dot-fun patterns.
- `App.tsx` — Page layout, form, state management, pulsating background spheres
- `components/TokenCard.tsx` — Token info card (image, name, badges, links, meta)
- `components/TwitterClaims.tsx` — X claims bullet list section
- `components/DomainBadge.tsx` — Domain quality pill badge (Custom/Dev/Rejected)
- `api/client.ts` — Centralized API client with typed responses
- `constants/api.ts` — API URL constants
- `utils.ts` — Display helpers (cleanUrl, shortenAddress, formatUsd)
- `index.css` — Tailwind v4 `@import` + `@theme` with brand colors and animations

**Dev setup:** Vite (5173) proxies `/api/*` to Express (3000). Both run via `concurrently`.
**Prod setup:** `vite build` → `dist/client/` → Express serves static files.

## Code Style

**All code must be thoroughly commented.** The project owner is learning to code, so every piece of new or modified code should include beginner-friendly comments explaining:
- What each function does and why it exists
- What each line/block does, especially non-obvious patterns (regex, reduce, spread, ternary, async/await, etc.)
- How APIs, libraries, and built-in functions work
- Why certain design decisions were made

Match the commenting style already present in the codebase — section headers with `// ====`, inline comments on most lines, and block comments before functions explaining their purpose and flow.

## Key Details

- DexScreener API: `https://api.dexscreener.com/tokens/v1/{chain}/{address}` — returns array of pairs, we pick highest liquidity
- SocialData API: `https://api.socialdata.tools/twitter/user/{handle}` for profile, `/twitter/user/{id}/tweets` for tweets
- LLM: Claude Sonnet (`claude-sonnet-4-5-20250929`) with structured JSON prompt, strips markdown fences before parsing
- Solana-only — every address is treated as a Solana token (no chain detection)
- Domain blocklists in `domainCheck.ts` are the core business logic — social domains, aggregator domains, free builder suffixes, and developer platform suffixes
- Static files served with no-cache headers to prevent browser caching stale JS
- TypeScript strict mode enabled, target ES2022, output to `dist/`
- Server runs on port 3000 (configurable via PORT env var)
- Tailwind CSS v4 — uses `@import "tailwindcss"` + `@theme` block in `index.css` (not tailwind.config.js)
- Brand color: `#7c5cfc` (purple), available as `bg-brand`, `text-brand`, etc.
- Surface colors: `surface-0` through `surface-3` for dark theme layering
- Components use `React.FC<Props>` arrow function pattern with named exports
- Prettier (printWidth: 120) + ESLint configured, matching stream-dot-fun conventions
