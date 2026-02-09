# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev          # Start both servers: Express (3000) + Vite (5173)
npm run server:dev   # Start Express backend only
npm run client:dev   # Start Vite React frontend only
npm run build        # Compile TypeScript backend + Vite React frontend
npm start            # Run production build from dist/index.js
```

ESLint and Prettier are configured for the frontend (`src/`).

## Environment Variables

Required in `.env` (both optional — X analysis is skipped without them):

- `SOCIALDATA_API_KEY` — SocialData.tools API key for X/Twitter data
- `ANTHROPIC_API_KEY` — Anthropic API key for Claude Haiku analysis
- `PORT` — Server port (default: 3000)

## Architecture

LarpScan is a token larp detector. Users paste a token contract address (Solana or Base), the server fetches metadata from DexScreener, checks whether the linked website is a real domain or junk, and optionally analyzes the X/Twitter account with Claude Haiku.

**Request flow:**

```
React App (src/) → GET /api/check/:address → backend/index.ts
  1. Detect chain from address format (0x → Base, otherwise Solana)
  2. Fetch token data from DexScreener API (highest-liquidity pair)
  3. Run domain classification via runTier1() from filter.ts
  4. If twitter URL exists, run analyzeTwitter() from twitter.ts
     → SocialData API (profile + tweets) → Claude Haiku (classification)
  5. Return { token, tier1, twitter }
```

**Backend (`backend/`):**
- `index.ts` — Express server, single API endpoint, DexScreener fetch logic, chain auto-detection. Serves `dist/client/` as static files in production.
- `filter.ts` — `runTier1()` classifies website domains against hardcoded blocklists. Domains pass as "custom" or "developer", or get rejected as "social", "aggregator", or "free-builder"
- `twitter.ts` — `analyzeTwitter()` fetches X profile + tweets from SocialData API, sends to Claude Haiku for verdict (legit/suspicious/meme), returns structured analysis with claims and red flags
- `types.ts` — `Token`, `TwitterAnalysis` interfaces

**Frontend (`src/`):** React + Vite + Tailwind CSS v4. Dark theme with pulsating brand-colored gradient spheres, styled after stream-dot-fun patterns.
- `App.tsx` — Page layout, form, state management, pulsating background spheres
- `components/TokenCard.tsx` — Token info card (image, name, badges, links, meta)
- `components/TwitterClaims.tsx` — X claims bullet list section
- `components/ChainBadge.tsx` — Solana purple / Base blue pill badge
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
- LLM: Claude Haiku (`claude-haiku-4-5-20251001`) with structured JSON prompt, strips markdown fences before parsing
- Chain detection: address starting with `0x` → "base", everything else → "solana"
- Domain blocklists in `filter.ts` are the core business logic — social domains, aggregator domains, free builder suffixes, and developer platform suffixes
- Static files served with no-cache headers to prevent browser caching stale JS
- TypeScript strict mode enabled, target ES2022, output to `dist/`
- Server runs on port 3000 (configurable via PORT env var)
- Tailwind CSS v4 — uses `@import "tailwindcss"` + `@theme` block in `index.css` (not tailwind.config.js)
- Brand color: `#7c5cfc` (purple), available as `bg-brand`, `text-brand`, etc.
- Surface colors: `surface-0` through `surface-3` for dark theme layering
- Components use `React.FC<Props>` arrow function pattern with named exports
- Prettier (printWidth: 120) + ESLint configured, matching stream-dot-fun conventions
