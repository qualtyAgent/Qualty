# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Monorepo Structure

This is a multi-package repository with two services:

```
qualty/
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
# Development
npm run dev              # Start both servers: NestJS (3000) + Vite (5173)
npm run server:dev       # Start NestJS backend only (nest start --watch)
npm run client:dev       # Start Vite React frontend only

# Build
npm run build            # Build backend + frontend (separate outputs)
npm run build:backend    # nest build → backend/dist/
npm run build:frontend   # vite build → frontend/dist/

# Production
npm start                # Alias for backend production start (node dist/main.js)
npm run server:start     # Start backend production server only
npm run client:start     # Preview frontend production build (vite preview)

# Code quality
npm run lint             # Lint both frontend and backend
npm run lint:fix         # Lint + auto-fix both
npm run format           # Prettier format both
npm run format:check     # Prettier check both (no write)
```

ESLint and Prettier are configured per service. Frontend uses React plugins + browser globals. Backend uses Node.js globals.

## Environment Variables

Put environment variables in `backend/.env`.
`backend/.env.local` can be used for local overrides (loaded first by NestJS ConfigModule).

- `SOCIALDATA_API_KEY` — SocialData.tools API key for X/Twitter data
- `ANTHROPIC_API_KEY` — Anthropic API key for Claude Sonnet analysis
- `PORT` — Server port (default: 3000)
- `CLIENT_DOMAIN` — Production frontend origin for CORS (e.g. `https://qualty.io`). Localhost is always allowed.

## Architecture

Qualty is a Solana token larp detector. Users paste a Solana token contract address, the server fetches metadata from DexScreener (with pump.fun fallback), checks whether the linked website is a real domain or junk, and optionally analyzes the X/Twitter account with Claude Sonnet.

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

**SSE protocol:** Both endpoints stream responses as Server-Sent Events. The backend `withSse()` helper (in `utils/sse.ts`) sends events in this format:
- `{ type: "log", message: string }` — progress messages displayed to the user during processing
- `{ type: "result", data: T }` — final payload, sent once at the end

The frontend `sseRequest<T>()` helper (in `api/sse.ts`) parses these events, forwards logs via an `onLog` callback, and resolves with the `result` data.

**Backend (`backend/src/`):**

NestJS with dependency injection. All services are registered as providers in `app.module.ts`. The backend uses decorators (`experimentalDecorators` + `emitDecoratorMetadata` enabled in tsconfig).

- `main.ts` — Nest bootstrap, CORS config, global prefix (`api/v1`), global pipes and filters.
- `app.module.ts` — Nest wiring for controllers and providers. Uses `ConfigModule.forRoot()` for env loading.
- `controllers/token-check.controller.ts` — `GET /api/v1/tokens/:address/check`, calls service via `withSse()`.
- `controllers/browser-verifications.controller.ts` — `POST /api/v1/browser-verifications`, calls service via `withSse()`.
- `validators/token-check.dto.ts` — DTO for the `:address` route param (trim + non-empty).
- `validators/browser-verification.dto.ts` — DTOs for the browser-verifications body (url + validated claim objects).
- `services/token-check.service.ts` — Main token-check orchestration flow.
- `services/token-metadata.service.ts` — DexScreener + pump.fun fetch logic.
- `services/twitter-agent/` — Twitter agent package (SocialData + Claude claim extraction). Entry: `twitter-agent.service.ts`.
- `services/browser-agent/` — Browser agent package (Playwright + Claude verification). Multi-agent: Orchestrator → Investigator. Entry: `browser-agent.service.ts`.
- `services/browser/browser.runtime.ts` — Playwright browser singleton runtime.
- `services/browser/browser-lifecycle.service.ts` — Application shutdown cleanup for Chromium.
- `types/` — Shared backend types: `token.ts`, `twitter.ts`, `verification.ts`, `common.ts`.
- `utils/domain.ts` — Domain classification helper (`runTier1`).
- `utils/sse.ts` — SSE stream helper + `withSse()` wrapper for automatic error handling.
- `utils/global-exception.filter.ts` — Global exception filter for non-SSE routes.
- `utils/api-validation.pipe.ts` — Global DTO validation + error formatting.
- `utils/twitter.ts` — Shared twitter URL and handle helpers.
- `utils/load-env.ts` — Dotenv loading (imported side-effect in `main.ts`).

**Frontend (`frontend/src/`):**

React + Vite + Tailwind CSS v4 + TanStack Router (file-based routing).

- **Routing:** TanStack Router with file-based route generation. Routes live in `routes/`, auto-generated tree in `routeTree.gen.ts`. The Vite plugin (`@tanstack/router-plugin/vite`) regenerates the route tree on file changes.
  - `routes/__root.tsx` — Root route, renders `RootLayout`
  - `routes/index.tsx` — Home page, renders `ScanPage` (unified scan pipeline)
- **Layouts:** `layouts/RootLayout.tsx` — Shared layout with centered brand name, background spheres (no nav — single page app)
- **Pages:** `pages/ScanPage.tsx` — Unified scan page: address input → token check → claim extraction → browser verification
- **Features:** Feature-based organization under `features/`:
  - `features/scan/` — Scan pipeline: `hooks/useScan.ts` (state machine hook chaining both SSE calls), `components/ScanForm.tsx` (address input), `components/ScanLogPanel.tsx` (unified log panel)
- **Shared components:** `components/TokenCard.tsx`, `components/TwitterClaims.tsx`, `components/DomainBadge.tsx`, `components/ClaimVerification.tsx`
- **API layer:** `api/sse.ts` (SSE stream client), `api/endpoints/` (typed endpoint functions), `api/types/` (response types). Barrel export from `api/index.ts`.
- **Constants:** `constants/api.ts` — API URL constants (`VITE_API_BASE_URL` default: `http://localhost:3000/api/v1`)
- **Utils:** `utils/string.ts` — Display helpers (cleanUrl, shortenAddress, formatUsd)
- **Styles:** `index.css` — Tailwind v4 `@import` + `@theme` with brand colors and animations

**Dev setup:** Frontend (5173) calls backend (3000) directly via `VITE_API_BASE_URL`. Both run via `concurrently`.
**Prod setup:** Backend and frontend are independent artifacts. Backend serves API only (no static frontend serving).

## Code Style

**All code must be thoroughly commented.** The project owner is learning to code, so every piece of new or modified code should include beginner-friendly comments explaining:
- What each function does and why it exists
- What each line/block does, especially non-obvious patterns (regex, reduce, spread, ternary, async/await, etc.)
- How APIs, libraries, and built-in functions work
- Why certain design decisions were made

Match the commenting style already present in the codebase — section headers with `// ====`, inline comments on most lines, and block comments before functions explaining their purpose and flow.

**Use arrow functions for standalone/outside functions** (`const foo = () => {}`), not `function` declarations. Class methods should use regular method syntax (`methodName() {}`), not arrow function properties.

## Key Details

- DexScreener API: `https://api.dexscreener.com/tokens/v1/{chain}/{address}` — returns array of pairs, we pick highest liquidity
- SocialData API: `https://api.socialdata.tools/twitter/user/{handle}` for profile, `/twitter/user/{id}/tweets` for tweets
- LLM: Claude Sonnet (`claude-sonnet-4-5-20250929`) with structured JSON prompt, strips markdown fences before parsing
- Solana-only — every address is treated as a Solana token (no chain detection)
- Domain blocklists in `utils/domain.ts` are core business logic — social domains, aggregator domains, free builder suffixes, and developer platform suffixes
- TypeScript strict mode enabled in both packages; backend targets ES2022 (CommonJS), frontend targets ES2020 (ESNext/bundler)
- Server runs on port 3000 (configurable via PORT env var)
- Tailwind CSS v4 — uses `@import "tailwindcss"` + `@theme` block in `index.css` (not tailwind.config.js). Vite plugin: `@tailwindcss/vite`
- Brand color: `#7c5cfc` (purple), available as `bg-brand`, `text-brand`, etc.
- Surface colors: `surface-0` through `surface-3` for dark theme layering
- Components use `React.FC<Props>` arrow function pattern with named exports
- Prettier (printWidth: 120) + ESLint configured per service
- Frontend uses `prettier-plugin-tailwindcss` for class sorting and `prettier-plugin-classnames` for class wrapping
- Browser agent tools live in `services/browser-agent/tools/` — each tool is a separate file registered in `tools/registry.ts`
