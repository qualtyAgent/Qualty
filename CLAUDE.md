# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Monorepo Structure

This is a multi-package repository with two services:

```
larpscan/
├── package.json          # Root script orchestrator
├── frontend/             # React + Vite + Tailwind (port 5173)
│   ├── package.json
│   ├── vite.config.ts
│   ├── tsconfig.json
│   ├── eslint.config.js
│   ├── .prettierrc
│   ├── index.html
│   └── src/
└── backend/              # NestJS API server (port 3000)
    ├── package.json
    ├── nest-cli.json
    ├── tsconfig.json
    ├── eslint.config.mjs
    └── src/
        ├── main.ts
        ├── app.module.ts
        ├── controllers/
        ├── validators/
        ├── services/
        ├── types/
        └── utils/
```

## Commands

```bash
npm run dev          # Start both servers: NestJS (3000) + Vite (5173)
npm run server:dev   # Start NestJS backend only (nest start --watch)
npm run client:dev   # Start Vite React frontend only
npm run build        # Build backend + frontend (separate outputs)
npm run build:backend
npm run build:frontend
npm start            # Alias for backend production start
npm run server:start # Start backend production server only
npm run client:start # Preview frontend production build
npm run lint         # Lint both frontend and backend
```

ESLint and Prettier are configured per service. Frontend uses React plugins + browser globals. Backend uses Node.js globals.

## Environment Variables

Put environment variables in `backend/.env`.
`backend/.env.local` can be used for local overrides.

- `SOCIALDATA_API_KEY` — SocialData.tools API key for X/Twitter data
- `ANTHROPIC_API_KEY` — Anthropic API key for Claude Sonnet analysis
- `PORT` — Server port (default: 3000)

## Architecture

LarpScan is a Solana token larp detector. Users paste a Solana token contract address, the server fetches metadata from DexScreener (with pump.fun fallback), checks whether the linked website is a real domain or junk, and optionally analyzes the X/Twitter account with Claude Sonnet.

**Request flow:**

```
React App (frontend/src/) → GET /api/v1/tokens/:address/check → backend/src/controllers/token-check.controller.ts
  1. Fetch token data from DexScreener API (Solana, highest-liquidity pair)
  1b. If missing or no social links, fallback to pump.fun API
  2. Run domain classification via runTier1() from utils/domain.ts
  3. If twitter URL exists, run analyzeTwitter() from services/twitter-agent/
     → SocialData API (profile + tweets) → Claude Sonnet (claim extraction)
  4. Return { token, tier1, twitter } via SSE stream
```

**Backend (`backend/src/`):**
- `main.ts` — Nest bootstrap for API server + dotenv loading. Registers global pipes and filters.
- `app.module.ts` — Nest wiring for controllers and providers.
- `controllers/token-check.controller.ts` — `GET /api/v1/tokens/:address/check`, calls service via `withSse()`.
- `controllers/browser-verifications.controller.ts` — `POST /api/v1/browser-verifications`, calls service via `withSse()`.
- `validators/token-check.dto.ts` — DTO for the `:address` route param (trim + non-empty).
- `validators/browser-verification.dto.ts` — DTOs for the browser-verifications body (url + validated claim objects).
- `services/token-check.service.ts` — Main token-check orchestration flow.
- `services/token-metadata.service.ts` — DexScreener + pump.fun fetch logic.
- `services/browser/` — shared browser infrastructure for lifecycle and runtime.
- `services/twitter-agent/` — Twitter agent package (SocialData + Claude claim extraction).
- `services/browser-agent/` — Browser agent package (Playwright + Claude verification).
- `services/browser/browser.runtime.ts` — Playwright browser singleton runtime.
- `services/browser/browser-lifecycle.service.ts` — application shutdown cleanup for Chromium.
- `types/token.ts` — shared token metadata type.
- `types/twitter.ts` — shared X/Twitter analysis types.
- `types/verification.ts` — shared browser verification types.
- `utils/domain.ts` — domain classification helper (`runTier1`).
- `utils/sse.ts` — SSE stream helper + `withSse()` wrapper for automatic error handling.
- `utils/global-exception.filter.ts` — global exception filter for non-SSE routes (HttpException vs unexpected).
- `utils/api-validation.pipe.ts` — global DTO validation + error formatting.
- `utils/twitter.ts` — shared twitter URL and handle helpers.

**Frontend (`frontend/src/`):** React + Vite + Tailwind CSS v4. Dark theme with pulsating brand-colored gradient spheres, styled after stream-dot-fun patterns.
- `App.tsx` — Page layout, form, state management, pulsating background spheres
- `components/TokenCard.tsx` — Token info card (image, name, badges, links, meta)
- `components/TwitterClaims.tsx` — X claims bullet list section
- `components/DomainBadge.tsx` — Domain quality pill badge (Custom/Dev/Rejected)
- `api/client.ts` — Centralized API client with typed responses
- `constants/api.ts` — API URL constants
- `utils/string.ts` — Display helpers (cleanUrl, shortenAddress, formatUsd)
- `index.css` — Tailwind v4 `@import` + `@theme` with brand colors and animations

**Dev setup:** Frontend (5173) calls backend directly through `VITE_API_BASE_URL` (default: `http://localhost:3000/api/v1`). Both run via `concurrently`.
**Prod setup:** Backend and frontend are independent artifacts.
- Backend build output: `backend/dist`
- Frontend build output: `frontend/dist`
- Backend serves API only (no static frontend serving).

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
- Domain blocklists in `utils/domain.ts` are core business logic — social domains, aggregator domains, free builder suffixes, and developer platform suffixes
- TypeScript strict mode enabled, target ES2022, output to `dist/`
- Server runs on port 3000 (configurable via PORT env var)
- Tailwind CSS v4 — uses `@import "tailwindcss"` + `@theme` block in `index.css` (not tailwind.config.js)
- Brand color: `#7c5cfc` (purple), available as `bg-brand`, `text-brand`, etc.
- Surface colors: `surface-0` through `surface-3` for dark theme layering
- Components use `React.FC<Props>` arrow function pattern with named exports
- Prettier (printWidth: 120) + ESLint configured, matching stream-dot-fun conventions
