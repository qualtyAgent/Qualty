# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Monorepo Structure

This is a multi-package repository with two services:

```
qualty/
├── package.json               # Root script orchestrator
├── docker-compose.yml         # Local dev (Postgres + Valkey)
├── docker-compose.prod.yml    # Production (backend + frontend + Watchtower)
├── scripts/                   # Deployment scripts (deploy.sh, deploy-backend.sh, deploy-frontend.sh)
├── frontend/                  # React + Vite + Tailwind (port 5173)
│   ├── Dockerfile
│   ├── package.json
│   ├── vite.config.ts
│   ├── tsconfig.json
│   ├── eslint.config.js
│   ├── .prettierrc
│   ├── index.html
│   └── src/
└── backend/                   # NestJS API server (port 3000)
    ├── Dockerfile
    ├── package.json
    ├── nest-cli.json
    ├── tsconfig.json
    ├── eslint.config.mjs
    └── src/
        ├── main.ts
        ├── app.module.ts
        ├── config.ts          # Centralized typed config (reads all env vars)
        ├── assets/            # Static files copied to dist/ by nest build
        │   ├── fonts/         # TTF fonts for report image generation (JetBrains Mono, Sora)
        │   └── images/        # Background images (report_card.png)
        ├── controllers/
        ├── validators/
        ├── services/
        │   ├── llm/           # Provider-agnostic LLM service (abstract + Anthropic impl)
        │   ├── twitter-agent/ # NestJS module: SocialData + LLM claim extraction
        │   └── browser-agent/ # Browser verification (Playwright + Claude)
        ├── infrastructure/
        │   ├── http/          # HTTP metrics interceptor + route normalization
        │   ├── metrics/       # Prometheus registry + MetricsRecorder singleton
        │   ├── persistence/   # TypeORM entities, repos, migrations
        │   └── queue/         # BullMQ + Valkey queue infrastructure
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

# Tests
npm test                        # Run all tests (backend + frontend)
npm run test:backend            # Backend only (Jest 30 + ts-jest)
npm run test:frontend           # Frontend only (Vitest)

# Tests — run specific subsets (from each package directory)
npx jest tests/verification-pipeline/  # Backend: specific test folder
npx vitest run tests/verification/     # Frontend: specific test folder

# Coverage
npm run test:coverage           # Run all tests with coverage (backend + frontend)
npm run test:coverage:backend   # Backend coverage (Jest + V8 provider)
npm run test:coverage:frontend  # Frontend coverage (Vitest + @vitest/coverage-v8)
```

ESLint and Prettier are configured per service. Frontend uses React plugins + browser globals. Backend uses Node.js globals.

## Environment Variables

Put environment variables in `backend/.env`.
`backend/.env.local` can be used for local overrides (loaded with `override: true` by `utils/load-env.ts`).

**API keys:**
- `SOCIALDATA_API_KEY` — SocialData.tools API key for X/Twitter data
- `ANTHROPIC_API_KEY` — Anthropic API key for using their Claude models for analysis

**Server:**
- `PORT` — Server port (default: 3000)
- `CLIENT_DOMAIN` — Production frontend origin for CORS (e.g. `https://qualty.io`). Localhost is always allowed.

**Database (PostgreSQL):**
- `DB_HOST` (default: `localhost`)
- `DB_PORT` (default: `5432`)
- `DB_USER_NAME` — **required**, no default
- `DB_USER_PASSWORD` — **required**, no default
- `DB_NAME` (default: `${DB_NAME_PREFIX:-qualty}-dev`)
- `DB_NAME_PREFIX` (default: `qualty`) — used by docker-compose to construct DB name with environment suffix
- `DB_LOGGING` (default: `false`, set `true` for SQL logs)
- `DB_POOL_MAX` (default: `20`)
- `RUN_DB_MIGRATIONS` (default: `false`, set `true` to auto-run on startup)

**AWS (DynamoDB for browser-agent learnings):**

The browser agent stores learnings (cross-claim knowledge) in AWS DynamoDB. Both dev and prod access the same table using AWS credentials — no SSH tunnels or separate DB connections needed. `DynamoDBService` manages the client lifecycle and crashes the app on startup if DynamoDB is unreachable.

- `AWS_ACCESS_KEY_ID` — IAM user access key
- `AWS_SECRET_ACCESS_KEY` — IAM user secret key
- `AWS_REGION` — AWS region (e.g. `eu-central-1`)
- `DYNAMODB_LEARNINGS_TABLE` — Table name (default: `qualty-learnings`)

**Valkey (Redis-compatible queue backend):**
- `VALKEY_HOST` (default: `localhost`)
- `VALKEY_PORT` (default: `6379`)
- `VALKEY_PASSWORD` (optional)

**Queue:**
- `VERIFY_USE_QUEUE` (default: `false`, set `true` for queue-based verification)
- `VERIFY_WORKER_CONCURRENCY` (default: `5`) — BullMQ worker concurrency

**Browser agent:**
- `BROWSER_VISIBLE` (default: `false`, set `true` for headed Chromium with slowMo)
- `HELIUS_RPC_URL` (optional) — Solana RPC endpoint for wallet operations
- `FUNDER_PRIVATE_KEY` (optional) — Funder wallet private key for on-chain operations

**Langfuse (observability):**
- `LANGFUSE_SECRET_KEY` (optional)
- `LANGFUSE_PUBLIC_KEY` (optional)
- `LANGFUSE_BASE_URL` (default: `http://localhost:3002`)
- `LANGFUSE_SAMPLE_RATE` (optional) — Tracing sample rate, clamped to [0, 1]
- `LANGFUSE_ENVIRONMENT` (default: `NODE_ENV` or `development`)

**Twitter agent:**
- `CLAIM_EXTRACTION_MODEL` (default: `claude-sonnet-4-5-20250929`) — Anthropic model ID for claim extraction
- `CLAIM_EXTRACTION_TEMPERATURE` (default: `0`) — LLM temperature for claim extraction, clamped to [0, 1]

**Docker (VPS only):**
- `DOCKER_GID` — **required on VPS** — GID of the Docker socket's group. Prometheus needs this to read the socket for auto-discovery. Set once: `echo "DOCKER_GID=$(stat -c '%g' /var/run/docker.sock)" >> .env`

## Architecture

Qualty is a Solana token larp detector. Users paste a Solana token contract address, the server fetches metadata from DexScreener (with pump.fun fallback), checks whether the linked website is a real domain or junk, analyzes the X/Twitter account with Claude Sonnet to extract claims, and verifies those claims with a browser agent.

**Pipeline stages (cached):**

The scan pipeline has three stages. Each stage's results are persisted to PostgreSQL. On subsequent scans for the same token, the backend skips stages that are already cached and only runs what's missing:

```
Stage 1: Token metadata  → DexScreener / pump.fun → tokens table
Stage 2: Claim extraction → SocialData + LLM (e.g. Claude Sonnet) → verifications + claims tables
Stage 3: Verification     → Browser agent (Playwright + Claude) → claims table (verdict columns)
```

**Stages 1+2 run synchronously** via an SSE endpoint that streams progress logs.
**Stage 3 runs asynchronously** — the SSE result includes a `jobId` for a BullMQ job queued in Valkey. The frontend polls `GET /api/v1/queue/jobs/:jobId` to track progress. When `VERIFY_USE_QUEUE=false`, stage 3 runs inline (no queue).

Cache lookup order:
1. Full cache (token + claims + all claims verified) → return instantly
2. Claims cached but not verified → skip to Stage 3
3. Token cached but no claims → skip to Stage 2
4. Nothing cached → full pipeline from scratch

A `?force=true` query parameter bypasses the cache and runs everything from scratch.

**Best verdicts:** When returning results, the pipeline checks all previous verification runs for the same token. If any historical run returned `verified` for a claim, that verdict is shown instead of the latest run's potentially flaky result. Only `verified` is sticky — `larp` and other statuses always use the latest run. The `allClaimsVerified` check uses the latest run only.

**SSE protocol:** Stages 1+2 stream responses as Server-Sent Events. The backend `withSse()` helper (in `utils/sse.ts`) sends events in this format:
- `{ type: "log", message: string }` — progress messages displayed to the user during processing
- `{ type: "result", data: T }` — final payload, sent once at the end

The frontend `sseRequest<T>()` helper (in `api/sse.ts`) parses these events, forwards logs via an `onLog` callback, and resolves with the `result` data.

**Backend (`backend/src/`):**

NestJS with dependency injection. Feature packages are organized as NestJS modules (`LlmModule`, `TwitterAgentModule`, `QueueModule`, `PersistenceModule`) that encapsulate their providers and exports. Standalone services are registered directly in `app.module.ts`. The backend uses decorators (`experimentalDecorators` + `emitDecoratorMetadata` enabled in tsconfig).

- `main.ts` — Nest bootstrap, CORS config, global prefix (`api/v1`), global pipes and filters.
- `app.module.ts` — Nest wiring for controllers and providers.
- `config.ts` — Centralized typed config object (`CONFIG`). Imports `load-env.ts`, then reads all env vars once at module load time. Typed interfaces per section (`AppConfig`, `DbConfig`, `ValkeyConfig`, `QueueConfig`, etc.). Services import `CONFIG` instead of reading `process.env` directly. Also exports `requireEnv()` for vars that must be set.
- `controllers/verification.controller.ts` — `POST /api/v1/verifications/:address?force=true` (SSE, runs stages 1+2 and enqueues stage 3), `GET /api/v1/verifications/:address/status` (JSON, polls verification lifecycle state), `GET /api/v1/verifications/:address/report-image` (PNG report card, rate-limited 10 req/min per IP via `@nestjs/throttler`).
- `controllers/queue.controller.ts` — `GET /api/v1/queue` (all queue jobs), `GET /api/v1/queue/jobs/:jobId` (single job status).
- `controllers/health.controller.ts` — `GET /api/v1/health` health check.
- `controllers/metrics.controller.ts` — `GET /api/v1/metrics` Prometheus metrics. Imports `registry` directly from `infrastructure/metrics/prometheus.ts` and calls `registry.metrics()` / `registry.contentType`.
- `validators/verification-pipeline.dto.ts` — DTO for the `:address` route param (trim + non-empty).
- `services/verification-pipeline.service.ts` — Cache-aware pipeline orchestrator. Checks DB at each stage, only runs what's missing. Enriches results with best historical verdicts. Coordinates TokenService, ClaimService, VerificationService.
- `services/token.service.ts` — Token persistence layer: `findCached()`, `save()`, `getTwitterProfile()`, `updateTwitterProfile()`.
- `services/token-metadata.service.ts` — DexScreener + pump.fun fetch logic (external API calls).
- `services/claim.service.ts` — Claim extraction (`extractClaims()`), verdict persistence (`saveVerdicts()`), and best-verdict aggregation (`findBestVerdicts()`).
- `services/verification.service.ts` — Verification run lifecycle: `findLatest()`, `createWithClaims()`, `saveResults()`, `verify()` (browser agent with queue support).
- `services/queue.service.ts` — BullMQ queue operations: enqueue (with deduplication by token address), queue status, single job status.
- `services/report-image.service.ts` — Server-side PNG report card generator. Builds an SVG from token + verification data, fetches token images server-side (with IPFS gateway fallbacks), and renders to PNG via `@resvg/resvg-js`. Bundled TTF fonts in `assets/fonts/` are loaded by resvg for text rendering.
- `services/queue-time-estimator.service.ts` — Estimates wait times for queued and active jobs.
- `services/langfuse-lifecycle.service.ts` — Langfuse observability initialization and graceful shutdown.
- `services/llm/` — Provider-agnostic LLM service layer. `types.ts` defines the abstract `LlmService` class (doubles as a NestJS DI token), `TokenUsage`, `LlmStructuredCallOptions`, and `LlmStructuredResult` interfaces. `llm.module.ts` maps `LlmService` → `AnthropicLlmService` (swap `useClass` to switch providers). `anthropic/anthropic-llm.service.ts` implements structured output via `messages.parse()` + `zodOutputFormat()`, with SDK-level retry and timeout. `anthropic/pricing.ts` has a model pricing registry (`MODEL_PRICING`) and `computeCost()` for USD cost computation from raw API usage (handles cache write/read tokens). Barrel export via `index.ts`.
- `services/twitter-agent/` — NestJS module (`TwitterAgentModule`) for the claim extraction pipeline. Imports `LlmModule` for the LLM dependency. `twitter-agent.service.ts` orchestrates: extract handle → `SocialDataService.fetchProfile()` → `SocialDataService.fetchAllTweets()` → `LlmService.callStructured()` with `ClaimExtractionResponseSchema`. `social-data.service.ts` is an injectable service wrapping the SocialData.tools API using axios + axios-retry (replaces raw fetch + custom retry). `claim-extraction.prompt.ts` exports the system prompt and `buildUserMessage()` (prompt-only, no LLM call logic). `utils.ts` has pure helpers: `extractHandle()` and `deduplicateTweets()` (returns `{ texts, droppedDuplicates }`). `types.ts` defines SocialData response types and the `ClaimExtractionResponseSchema` Zod schema. Barrel export via `index.ts`.
- `services/browser-agent/` — Browser agent package (Playwright + Claude verification). Multi-agent: Orchestrator → Strategist → Investigator → Judge. Entry: `browser-agent.service.ts`. Includes claim classification, cost governance, wallet integration, and learning persistence. Logger (`logger.ts`) provides `VLog` interface with `log()`, `section()`, `logStructured()` methods — `VerifyLogger` for run-level logging, `ClaimLogger` for per-claim `[CN]`-prefixed logging. When running inside a queue job, `VerifyLogger` receives a `jobId` and prefixes all lines with `[job:<id>]` for log correlation across concurrent jobs.
- `services/browser/browser.runtime.ts` — Playwright browser singleton runtime.
- `services/browser/browser-lifecycle.service.ts` — Application shutdown cleanup for Chromium.
- `infrastructure/metrics/prometheus.ts` — prom-client `Registry` singleton with `backend_` prefix for default Node.js process metrics. Exported `registry` is used by `MetricsRecorder` (to register domain metrics) and `MetricsController` (to render exposition text).
- `infrastructure/metrics/metrics.ts` — `MetricsRecorder` singleton class (private constructor + `getInstance()`). Defines all domain metrics (verification runs, claims, LLM timing/tokens, HTTP requests) and exposes recording methods like `recordRun()`, `observeTokenUsage()`, `observeHttpRequest()`. Callers don't need to know about prom-client internals.
- `infrastructure/http/http-metrics.ts` — HTTP metrics facades and route normalization. `normalizeRoute()` replaces dynamic segments (Solana base58, UUIDs, hex, numeric) with `:id` to prevent Prometheus cardinality explosions. Thin wrappers delegate to `MetricsRecorder`.
- `infrastructure/http/http-metrics.interceptor.ts` — Global NestJS interceptor that measures request duration and records HTTP metrics via `http-metrics.ts`. Skips `/metrics` path.
- `infrastructure/persistence/` — TypeORM entities, repositories, migrations, and DB config (see Database section below).
- `infrastructure/queue/queue.module.ts` — NestJS module registering BullMQ queue + Valkey connection.
- `infrastructure/queue/queue.types.ts` — Queue job data, progress, and response interfaces.
- `infrastructure/queue/valkey.service.ts` — Valkey (Redis) client lifecycle management.
- `infrastructure/queue/verification.processor.ts` — BullMQ worker that processes stage 3 verification jobs.
- `types/` — Shared backend types: `token.ts`, `twitter.ts`, `verification.ts`, `verification-pipeline.ts`, `claim.ts`, `cost.ts`, `common.ts`.
- `utils/domain.ts` — Domain classification helper (`runDomainCheck`).
- `utils/ipfs.ts` — IPFS URL parsing and gateway rewriting (`extractIpfsPath`, `rewriteIpfsUrl`, `IPFS_GATEWAYS`). Used by both `TokenMetadataService` and `ReportImageService`.
- `utils/parsing.ts` — Typed parsing helpers (`parseInt`, `parseClampedFloat`, `readPositiveIntEnv`, `readBoundedFloatEnv`).
- `utils/sse.ts` — SSE stream helper + `withSse()` wrapper for automatic error handling.
- `utils/global-exception.filter.ts` — Global exception filter for non-SSE routes.
- `utils/api-validation.pipe.ts` — Global DTO validation + error formatting.
- `utils/twitter.ts` — Shared twitter handle display helper (`toDisplayHandle`).
- `utils/load-env.ts` — Dotenv loading (imported as side-effect by `config.ts`).
- `utils/langfuse.ts` — Langfuse client singleton and helper functions.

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
- `repositories/claim-verdict.repository.ts` — `findAllForToken()` (used by best-verdict aggregation).
- `dynamodb.service.ts` — DynamoDB client lifecycle + convenience methods (scan, get, put, delete, update).
- `repositories/learning.repository.ts` — Browser agent learning CRUD (uses `DynamoDBService`).
- `migrations/` — TypeORM auto-generated migrations.

**Frontend (`frontend/src/`):**

React + Vite + Tailwind CSS v4 + TanStack Router (file-based routing) + TanStack Query (mutations + queries) + Zustand (global state for verification lifecycle).

- **Routing:** TanStack Router with file-based route generation. Routes live in `routes/`, auto-generated tree in `routeTree.gen.ts`. The Vite plugin (`@tanstack/router-plugin/vite`) regenerates the route tree on file changes.
  - `routes/__root.tsx` — Root route, renders `RootLayout`
  - `routes/index.tsx` — Landing page (renders `LandingPage`)
  - `routes/dashboard/index.tsx` — Dashboard home page
  - `routes/dashboard/$address.tsx` — Verification details for a token (supports `?force=true` query param via `validateSearch`)
  - `routes/docs.tsx` — Documentation page
- **Layouts:** `layouts/RootLayout.tsx` — Shared layout with top nav, footer, background spheres
- **Pages:**
  - `pages/LandingPage.tsx` — Marketing landing page with address input CTA
  - `pages/DashboardPage.tsx` — Dashboard home: queue section + recent activity
  - `pages/VerificationDetailsPage.tsx` — Verification results for a specific token (stages 1+2 via SSE, stage 3 via job polling). Includes export dialog that displays a server-generated PNG report card (preloaded before dialog opens), with copy-to-clipboard and blob-based download.
  - `pages/DocsPage.tsx` — Documentation viewer
- **Features:** Feature-based organization under `features/`:
  - `features/verification/` — Verification pipeline components, hooks, and state:
    - `store.ts` — Zustand global store for verification lifecycle state. The lifecycle hook syncs all computed state here via `sync()`; components read individual fields via selectors (`useVerificationStore(s => s.field)`) to avoid unnecessary re-renders. `reset()` clears state on address change.
    - `hooks/useVerificationLifecycle.ts` — Orchestrates the full verification lifecycle. Wires status polling, SSE extraction, and job polling into one hook. Manages side effects (URL cleanup, SSE triggering, cache patching) and syncs all derived state to the Zustand store. Returns `void` — components read from the store.
    - `hooks/useExtractAndEnqueue.ts` — Runs stages 1+2 (SSE mutation), returns pipeline result with `jobId`
    - `hooks/useJobStatus.ts` — Polls a BullMQ job by ID until completion
    - `hooks/useVerificationStatus.ts` — Polls `GET /verifications/:address/status` for lifecycle state
    - `components/VerificationForm.tsx` — Address input with force re-verify option. Reads `formPhase` and `handleVerify` from the store; accepts optional `onVerify` prop for pages without the lifecycle hook (e.g. `DashboardPage`).
    - `components/VerificationStatusAlerts.tsx` — Contextual alert banners (loading, remote processing, SSE errors). Reads directly from the store.
    - `components/JobStatusCard.tsx` — Queue job progress card. Reads `jobId`, `jobData`, `isQueued`, `isCompleted` from the store. Self-manages visibility.
    - `components/TokenCard.tsx`, `TwitterClaims.tsx`, `VerificationResultsPanel.tsx`, `DomainBadge.tsx`, `DrainerWarning.tsx`, `NoSocialsNotice.tsx`
  - `features/queue/` — Queue status display:
    - `hooks/useQueueStatus.ts` — Polls `GET /api/v1/queue` every 5s
  - `features/dashboard/` — Dashboard page sections:
    - `components/DashboardQueueSection.tsx`, `DashboardActivityPanel.tsx` (reads pipeline state from Zustand store), `DashboardSurface.tsx`
  - `features/landing/` — Landing page sections:
    - `components/CtaBanner.tsx`, `HowItWorks.tsx`, `LandingAddressInput.tsx`, `ProblemsSolved.tsx`
  - `features/docs/` — Documentation viewer:
    - `components/DocsContentArea.tsx`, `DocsSidebar.tsx`
- **Shared components:** `components/ui/` (shadcn/ui: button, card, input, badge, tooltip, etc.), `components/navigation/` (`SiteTopNav.tsx`, `SiteFooter.tsx`), `components/social/SocialIconLink.tsx`, plus these extracted shared components:
  - `components/CopyableAddress.tsx` — Shortened address with click-to-copy + emerald checkmark flash. Accepts `iconClassName` for size overrides. Used in `TokenCard` and `DashboardQueueSection`.
  - `components/TokenImage.tsx` — Token avatar with automatic fallback to symbol initials. Size presets: `"sm"` (32px) and `"md"` (44px). Handles broken image URLs via `onError`.
  - `components/StatusBadge.tsx` — Pill-shaped status badge with color variants (`success`, `danger`, `muted`, `purple`, `purple-active`). Used by `DashboardQueueSection` (queue job statuses) and `VerificationResultsPanel` (claim verdict statuses).
  - `components/SectionPanel.tsx` — Reusable section card with dot + uppercase title + optional divider. Props: `title`, `dotColor` (`"muted"` | `"purple"`), `hasDivider`. Used for placeholder/empty states across dashboard and verification pages.
- **API layer:** `api/sse.ts` (SSE stream client), `api/endpoints/verify-token.ts`, `api/endpoints/queue.ts` (`fetchQueueStatus`, `fetchJobStatus`), `api/endpoints/verification-status.ts` (`fetchVerificationStatus`), `api/types/` (response types: `token.ts`, `twitter.ts`, `verification.ts`, `verification-pipeline.ts`, `claim.ts`, `queue.ts`). Barrel export from `api/index.ts`.
- **Constants:** `constants/api.ts` — API URL constants (`VITE_API_BASE_URL` default: `http://localhost:3000/api/v1`)
- **Utils:** `utils/string.ts` — Display helpers (cleanUrl, shortenAddress, formatUsd, formatDuration)
- **Styles:** `index.css` — Tailwind v4 `@import` + `@theme` with brand colors and animations

**Dev setup:** Frontend (5173) calls backend (3000) directly via `VITE_API_BASE_URL`. Both run via `concurrently`. Local services (Postgres, Valkey) run via `docker-compose.yml`.
**Prod setup:** Both services are Dockerized and deployed to a VPS via `docker-compose.prod.yml`. Watchtower auto-pulls new images from GHCR. Deploy scripts (`scripts/deploy.sh`, `deploy-backend.sh`, `deploy-frontend.sh`) build images locally and push to GHCR. Env vars are SCP'd from `backend/.env` to the VPS (note: `backend/.env.local` is local-only and not deployed — used for local Langfuse keys that differ from prod).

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
- Generate migrations with `npm run migration:generate`, run with `npm run migration:run`. **Exception: enum value additions.** TypeORM's auto-generator produces destructive drop+recreate SQL for enum changes. Hand-write these migrations using `ALTER TYPE ... ADD VALUE IF NOT EXISTS` instead — it's non-destructive and idempotent. See `1772500000000-add-broken-status.ts` for the pattern.
- Migration timestamps must reflect actual execution order. A migration that adds an enum value must have a timestamp *after* the migration that creates that enum.
- All new nullable columns should use `nullable: true` in the `@Column` decorator and `?: T | null` in TypeScript.
- Entities have conversion methods (`toToken()`, `toTwitterProfile()`, `toClaimVerdict()`, `toVerificationResult()`) to map nullable DB columns to clean optional interfaces. Use `?? undefined` for nullable → optional, `?? []` for nullable arrays.

**Service layering:**
- Pipeline orchestrator (`VerificationPipelineService`) → domain services (`TokenService`, `ClaimService`, `VerificationService`) → repositories → TypeORM.
- `TokenMetadataService` is for external API fetching only (DexScreener, pump.fun). `TokenService` handles DB persistence.
- Services should not skip layers (e.g. don't call repositories directly from the pipeline service).

**NestJS module pattern:**
- Feature packages that have internal dependencies (e.g. twitter-agent depends on LLM) are organized as NestJS modules, not loose providers. Each module encapsulates its providers and explicitly exports what consumers need.
- The `LlmService` abstract class doubles as a NestJS DI token — consumers inject `LlmService`, the module maps it to the concrete provider (`AnthropicLlmService`). Swapping providers is a one-line `useClass` change in `LlmModule`.
- Modules import other modules (e.g. `TwitterAgentModule` imports `LlmModule`), not individual services. This keeps the dependency graph clean.
- External API services (e.g. `SocialDataService`) use axios + axios-retry for automatic retry with exponential backoff, instead of custom retry wrappers.

**Testing conventions:**
- **Backend:** Jest 30 + ts-jest. Tests live in `backend/tests/` with pattern `**/*.test.ts`. Global setup in `backend/tests/setup.ts` silences NestJS Logger and dotenv notices.
- **Coverage:** V8 provider (`coverageProvider: 'v8'` in `jest.config.ts`). V8 measures coverage at the engine level, so TypeORM decorator arrow callbacks don't show up as uncovered lines. Target: 100% line coverage, ~99%+ branch coverage on all non-excluded files. Excluded: browser-agent, browser runtime, infrastructure lifecycle (DynamoDB, Valkey, Langfuse), NestJS wiring (modules, controllers, validators), config, types.
- **No dead branches:** Don't write defensive fallbacks that can never trigger (e.g. `?? defaultValue` when the left side is always defined, `Promise.allSettled` when the promises never reject). Dead code creates false confidence and noise in coverage reports.
- Shared mock factories in `backend/tests/mocks/factories.ts` — reusable builders for data objects (`mockToken`, `mockVerificationEntity`, etc.) and service stubs (`createMockTokenService`, `createMockVerificationService`, etc.).
- For services with DI, construct with mocks directly (`new Service(mockRepo as any)`) — no NestJS testing module needed. NestJS parameter decorators (`@InjectRepository`, `@InjectQueue`) are just metadata and don't affect constructor behavior. Use the shared `createMock*Service` factories from `factories.ts` instead of duplicating stubs per test file.
- Entity conversion methods are pure functions — test directly with `Object.assign(new Entity(), { ... })`.
- **Timers in tests:** When a test calls `onModuleInit()` or anything that creates `setInterval`/`setTimeout`, clean up in `afterEach` (e.g. `service.onModuleDestroy()`). Use `jest.useFakeTimers()` for timer-dependent tests. Use `.unref()` on timers that would otherwise keep Node alive after the test.
- **Frontend:** Vitest (same `describe`/`test`/`expect` API as Jest). Tests live in `frontend/tests/` with pattern `**/*.test.ts`. Config is in the `test` block of `vite.config.ts` with `globals: true`.
- Zustand store tests use the vanilla API (`useStore.getState()`) — no React rendering or DOM needed. Reset the store in `beforeEach` to prevent state leaking between tests.
- Zod schemas validate at external API boundaries (e.g. SocialData responses) — return `null` on validation failure.

## Key Details

- DexScreener API: `https://api.dexscreener.com/tokens/v1/{chain}/{address}` — returns array of pairs, we pick highest liquidity
- SocialData API: `https://api.socialdata.tools/twitter/user/{handle}` for profile, `/twitter/user/{id}/tweets` for tweets
- LLM: Provider-agnostic `LlmService` with Anthropic implementation. Uses `messages.parse()` + `zodOutputFormat()` for structured output (Zod schema validation built into the API call). Default model: `claude-sonnet-4-5-20250929` (configurable via `CLAIM_EXTRACTION_MODEL`). Cost computed from `MODEL_PRICING` registry in `services/llm/anthropic/pricing.ts`.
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
- Report image generation uses `@resvg/resvg-js` (Rust-based SVG→PNG renderer) with bundled TTF fonts (JetBrains Mono + Sora). Static assets in `backend/src/assets/` are copied to `dist/` via `nest-cli.json` `compilerOptions.assets`.
- Rate limiting uses `@nestjs/throttler` — global defaults in `ThrottlerModule.forRoot()`, enforced only on endpoints that apply `@UseGuards(ThrottlerGuard)` + `@Throttle()` (currently just the report-image endpoint).
