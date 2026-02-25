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

# Tests (run from backend/)
npm test                 # Run all backend tests (Jest 30 + ts-jest)
npx jest tests/verification-pipeline/  # Run a specific test folder
```

ESLint and Prettier are configured per service. Frontend uses React plugins + browser globals. Backend uses Node.js globals.

## Environment Variables

Put environment variables in `backend/.env`.
`backend/.env.local` can be used for local overrides (loaded first by NestJS ConfigModule).

**API keys:**
- `SOCIALDATA_API_KEY` — SocialData.tools API key for X/Twitter data
- `ANTHROPIC_API_KEY` — Anthropic API key for Claude Sonnet analysis

**Server:**
- `PORT` — Server port (default: 3000)
- `CLIENT_DOMAIN` — Production frontend origin for CORS (e.g. `https://qualty.io`). Localhost is always allowed.

**Database (PostgreSQL):**
- `DB_HOST` (default: `localhost`)
- `DB_PORT` (default: `5432`)
- `DB_USERNAME` / `DB_USER_NAME` (default: `postgres`)
- `DB_PASSWORD` / `DB_USER_PASSWORD` (default: `postgres`)
- `DB_NAME` (default: `qualty-dev`)
- `DB_LOGGING` (default: `false`, set `true` for SQL logs)
- `DB_POOL_MAX` (default: `20`)
- `RUN_DB_MIGRATIONS` (default: `false`, set `true` to auto-run on startup)

**AWS (DynamoDB for browser-agent learnings):**

The browser agent stores learnings (cross-claim knowledge) in AWS DynamoDB. Both dev and prod access the same table using AWS credentials — no SSH tunnels or separate DB connections needed. `DynamoDBService` manages the client lifecycle and crashes the app on startup if DynamoDB is unreachable.

- `AWS_ACCESS_KEY_ID` — IAM user access key
- `AWS_SECRET_ACCESS_KEY` — IAM user secret key
- `AWS_REGION` — AWS region (e.g. `eu-central-1`)
- `DYNAMODB_LEARNINGS_TABLE` — Table name (default: `qualty-learnings`)

**Browser agent:**
- `VERIFY_USE_QUEUE` (default: `false`, set `true` for queue-based verification)
- `BROWSER_VISIBLE` (default: `false`, set `true` for headed Chromium)

## Architecture

Qualty is a Solana token larp detector. Users paste a Solana token contract address, the server fetches metadata from DexScreener (with pump.fun fallback), checks whether the linked website is a real domain or junk, analyzes the X/Twitter account with Claude Sonnet to extract claims, and verifies those claims with a browser agent.

**Pipeline stages (cached):**

The scan pipeline has three stages. Each stage's results are persisted to PostgreSQL. On subsequent scans for the same token, the backend skips stages that are already cached and only runs what's missing:

```
Stage 1: Token metadata  → DexScreener / pump.fun → tokens table
Stage 2: Claim extraction → SocialData + LLM (e.g. Claude Sonnet) → verifications + claims tables
Stage 3: Verification     → Browser agent (Playwright + Claude) → claims table (verdict columns)
```

Cache lookup order:
1. Full cache (token + claims + all claims verified) → return instantly
2. Claims cached but not verified → skip to Stage 3
3. Token cached but no claims → skip to Stage 2
4. Nothing cached → full pipeline from scratch

A `?force=true` query parameter bypasses the cache and runs everything from scratch.

**SSE protocol:** All scan/verification endpoints stream responses as Server-Sent Events. The backend `withSse()` helper (in `utils/sse.ts`) sends events in this format:
- `{ type: "log", message: string }` — progress messages displayed to the user during processing
- `{ type: "result", data: T }` — final payload, sent once at the end

The frontend `sseRequest<T>()` helper (in `api/sse.ts`) parses these events, forwards logs via an `onLog` callback, and resolves with the `result` data.

**Backend (`backend/src/`):**

NestJS with dependency injection. All services are registered as providers in `app.module.ts`. The backend uses decorators (`experimentalDecorators` + `emitDecoratorMetadata` enabled in tsconfig).

- `main.ts` — Nest bootstrap, CORS config, global prefix (`api/v1`), global pipes and filters.
- `app.module.ts` — Nest wiring for controllers and providers. Uses `ConfigModule.forRoot()` for env loading.
- `controllers/verification.controller.ts` — `GET /api/v1/verifications/:address?force=true`, calls `VerificationPipelineService` via `withSse()`.
- `validators/verification-pipeline.dto.ts` — DTO for the `:address` route param (trim + non-empty).
- `services/verification-pipeline.service.ts` — Cache-aware pipeline orchestrator. Checks DB at each stage, only runs what's missing. Coordinates TokenService, ClaimService, VerificationService.
- `services/token.service.ts` — Token persistence layer: `findCached()`, `save()`, `getTwitterProfile()`, `updateTwitterProfile()`.
- `services/token-metadata.service.ts` — DexScreener + pump.fun fetch logic (external API calls).
- `services/claim.service.ts` — Claim extraction (`extractClaims()`) and verdict persistence (`saveVerdicts()`).
- `services/verification.service.ts` — Verification run lifecycle: `findLatest()`, `createWithClaims()`, `saveResults()`, `verify()` (browser agent with queue support).
- `services/twitter-agent/` — Twitter agent package (SocialData + Claude claim extraction). Entry: `twitter-agent.service.ts`. Uses Zod validation (`SocialDataRawTwitterProfileSchema`) on SocialData API responses.
- `services/browser-agent/` — Browser agent package (Playwright + Claude verification). Multi-agent: Orchestrator → Strategist → Investigator → Judge. Entry: `browser-agent.service.ts`.
- `services/browser/browser.runtime.ts` — Playwright browser singleton runtime.
- `services/browser/browser-lifecycle.service.ts` — Application shutdown cleanup for Chromium.
- `infrastructure/persistence/` — TypeORM entities, repositories, migrations, and DB config (see Database section below).
- `types/` — Shared backend types: `token.ts`, `twitter.ts`, `verification.ts`, `verification-pipeline.ts`, `claim.ts`, `cost.ts`, `common.ts`.
- `utils/domain.ts` — Domain classification helper (`runDomainCheck`).
- `utils/sse.ts` — SSE stream helper + `withSse()` wrapper for automatic error handling.
- `utils/global-exception.filter.ts` — Global exception filter for non-SSE routes.
- `utils/api-validation.pipe.ts` — Global DTO validation + error formatting.
- `utils/twitter.ts` — Shared twitter URL and handle helpers.
- `utils/load-env.ts` — Dotenv loading (imported side-effect in `main.ts`).

**Database (`backend/src/infrastructure/persistence/`):**

TypeORM with PostgreSQL. SnakeNamingStrategy converts camelCase properties to snake_case columns.

- `typeorm.config.ts` — DB connection config from env vars (see Environment Variables).
- `data-source.ts` — DataSource for CLI-based migrations.
- `persistence.module.ts` — NestJS module registering TypeORM + entities + repositories.
- `entities/token.entity.ts` — `tokens` table: address (PK), symbol, name, image, marketCap, liquidity, dexUrl, telegram, websites (jsonb), website, twitterUrl, twitterHandle, twitterBio, twitterFollowers. One-to-many with verifications. Has `toToken()` and `toTwitterProfile()` conversion methods.
- `entities/verification.entity.ts` — `verifications` table: id (PK auto), tweetsUsed (jsonb), cost (jsonb), verificationMetadata (jsonb). Many-to-one FK to tokens, one-to-many with claims. Has `allClaimsVerified` getter and `toVerificationResult()` conversion method.
- `entities/claim.entity.ts` — `claims` table: id (PK auto), position, claim, passCondition, status, evidence, reasonCode, confidence. Many-to-one FK to verifications. Has `toClaimVerdict()` conversion method.
- `repositories/token.repository.ts` — `saveToken()`, `findByAddress()`, `updateTwitterProfile()`.
- `repositories/verification.repository.ts` — `findLatestByAddress()`, `createForToken()`, `saveVerificationMetadata()`.
- `repositories/claim.repository.ts` — `updateClaimVerdicts()`.
- `dynamodb.service.ts` — DynamoDB client lifecycle + convenience methods (scan, get, put, delete, update).
- `repositories/learning.repository.ts` — Browser agent learning CRUD (uses `DynamoDBService`).
- `migrations/` — TypeORM auto-generated migrations.

**Frontend (`frontend/src/`):**

React + Vite + Tailwind CSS v4 + TanStack Router (file-based routing) + TanStack Query (mutations).

- **Routing:** TanStack Router with file-based route generation. Routes live in `routes/`, auto-generated tree in `routeTree.gen.ts`. The Vite plugin (`@tanstack/router-plugin/vite`) regenerates the route tree on file changes.
  - `routes/__root.tsx` — Root route, renders `RootLayout`
  - `routes/index.tsx` — Home page, renders `VerificationPage` (unified verification pipeline)
- **Layouts:** `layouts/RootLayout.tsx` — Shared layout with centered brand name, background spheres (no nav — single page app)
- **Pages:** `pages/VerificationPage.tsx` — Unified verification page: address input → verification pipeline → results
- **Features:** Feature-based organization under `features/`:
  - `features/verification/` — Verification flow: `hooks/useVerify.ts` (pipeline lifecycle hook — exposes `verify()`, phase, result, error, logs), `components/VerificationForm.tsx` (address input + force re-verify, owns its own form state), `components/VerificationLogPanel.tsx` (unified log panel)
- **Shared components:** `components/TokenCard.tsx`, `components/TwitterClaims.tsx`, `components/DomainBadge.tsx`, `components/ClaimVerification.tsx`, `components/NoSocialsNotice.tsx`
- **API layer:** `api/sse.ts` (SSE stream client), `api/endpoints/verify-token.ts` (`verifyToken()` function), `api/types/` (response types: `token.ts`, `twitter.ts`, `verification.ts`, `verification-pipeline.ts`, `claim.ts`). Barrel export from `api/index.ts`.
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

Match the commenting style already present in the codebase — use JSDoc (`/** */`) before exported functions, components, constants, interfaces, and their fields. JSDoc shows up in IDE hover tooltips and autocomplete — use it instead of `//` for anything that's exported.

**JSDoc quality rules:**
- Every JSDoc must add value beyond the name. Don't restate the name in different words (e.g. `/** Fetches data. */` on `fetchData` is useless).
- For utility functions where the name alone isn't enough, add `@example` tags showing real usage.
- Don't add JSDoc to self-explanatory things like `createdAt`/`updatedAt` timestamp fields.

**Use arrow functions for standalone/outside functions** (`const foo = () => {}`), not `function` declarations. Class methods should use regular method syntax (`methodName() {}`), not arrow function properties.

**Form submit handlers use `SubmitEvent<HTMLFormElement>`** (imported from `react` as `type SubmitEvent`), NOT `FormEvent<HTMLFormElement>`.

## Best Practices

**Error handling in services that call external APIs:**
- If a method's return type already encodes failure (e.g. `Promise<T | null>`), catch errors *inside* the method and return `null`. This keeps the caller's fallback logic clean and prevents unhandled exceptions from skipping downstream steps.
- Reserve the global exception filter (`global-exception.filter.ts`) and `withSse()` error handling for truly unexpected bugs, not expected failures like "external API is down."
- Example: `TokenMetadataService.fetchFromDexScreener()` catches network errors internally and returns `null`, so the caller can fall through to pump.fun without a try/catch.

**Caching and persistence:**
- Persist everything that's expensive to re-fetch (external API calls, LLM results) to the database. Token metadata, extracted claims, and verification results are all cached in PostgreSQL.
- Cache has no TTL — cached data is always valid. Users can force a re-scan to bypass the cache.
- When building new pipeline stages, always check the DB for existing results before calling external APIs.

**Frontend data fetching:**
- Use TanStack Query `useMutation` for actions that trigger server work (scans, verifications). Use `useQuery` for passive data loading.
- SSE streaming works inside mutations via the `onLog` callback pattern — the mutation function calls `sseRequest()` which streams logs, and React state accumulates them.

**Database conventions:**
- TypeORM with PostgreSQL. SnakeNamingStrategy auto-converts camelCase to snake_case.
- Entities live in `infrastructure/persistence/entities/`, repositories in `repositories/`.
- Generate migrations with `npm run migration:generate`, run with `npm run migration:run`.
- All new nullable columns should use `nullable: true` in the `@Column` decorator and `?: T | null` in TypeScript.
- Entities have conversion methods (`toToken()`, `toTwitterProfile()`, `toClaimVerdict()`, `toVerificationResult()`) to map nullable DB columns to clean optional interfaces. Use `?? undefined` for nullable → optional, `?? []` for nullable arrays.

**Service layering:**
- Pipeline orchestrator (`VerificationPipelineService`) → domain services (`TokenService`, `ClaimService`, `VerificationService`) → repositories → TypeORM.
- `TokenMetadataService` is for external API fetching only (DexScreener, pump.fun). `TokenService` handles DB persistence.
- Services should not skip layers (e.g. don't call repositories directly from the pipeline service).

**Testing conventions:**
- Jest 30 + ts-jest. Tests live in `backend/tests/` with pattern `**/*.test.ts`.
- Shared mock factories in `backend/tests/mocks/factories.ts` — reusable builders for `Token`, `TwitterProfile`, `VerificationResult`, `TokenEntity`, `VerificationEntity`, etc.
- For services with DI, construct manually with `jest.fn()` mocks — no NestJS testing module needed.
- Entity conversion methods are pure functions — test directly with `Object.assign(new Entity(), { ... })`.
- Zod schemas validate at external API boundaries (e.g. SocialData responses) — return `null` on validation failure.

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
