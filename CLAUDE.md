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
        ├── app.module.ts      # Slim root — imports feature modules only
        ├── config.ts          # Centralized typed config (reads all env vars)
        ├── assets/            # Static files copied to dist/ by nest build
        │   ├── fonts/         # TTF fonts for report image generation (JetBrains Mono, Sora)
        │   └── images/        # Background images (report_card.png)
        │
        │── token/             # Token metadata fetching + persistence
        │── claim/             # Claim extraction, verdicts, best-verdict aggregation
        │── verification/      # Verification run lifecycle + BullMQ processor
        │── verification-pipeline/  # Pipeline orchestrator + HTTP controller + report image
        │── public-api/        # Public read-only API for token data
        │── queue/             # BullMQ queue operations + controller + time estimator
        │── llm/               # Provider-agnostic LLM service (abstract + Anthropic impl)
        │── twitter-agent/     # NestJS module: SocialData + LLM claim extraction
        │── sprinter/          # Fast website scanner (CA + socials checks)
        │
        ├── services/
        │   ├── browser-agent/ # Browser verification (Playwright + Claude)
        │   └── browser/       # Playwright browser singleton + lifecycle
        ├── infrastructure/
        │   ├── controllers/   # Health + metrics controllers (non-domain)
        │   ├── dynamodb/      # DynamoDB client lifecycle + table abstraction
        │   ├── valkey/        # ValkeyModule — shared Redis client for cache ops
        │   ├── http/          # Exception filter, validation pipe, metrics interceptor
        │   ├── metrics/       # Prometheus registry + MetricsRecorder singleton
        │   └── persistence/   # TypeORM connection config + migrations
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

**AWS:**

- `AWS_ACCESS_KEY_ID` — IAM user access key
- `AWS_SECRET_ACCESS_KEY` — IAM user secret key
- `AWS_REGION` — AWS region (e.g. `eu-central-1`)

**Valkey (Redis-compatible queue backend):**
- `VALKEY_HOST` (default: `localhost`)
- `VALKEY_PORT` (default: `6379`)
- `VALKEY_PASSWORD` (optional)

**Queue:**
- `VERIFY_USE_QUEUE` (default: `false`, set `true` for queue-based verification)
- `VERIFY_WORKER_CONCURRENCY` (default: `5`) — BullMQ worker concurrency
- `VERIFY_JOB_ATTEMPTS` (default: `3`) — Max attempts per job (includes retries from stalled deploys)

**Browser agent:**
- `BROWSER_WS_ENDPOINT` (default: `ws://localhost:3001`) — WebSocket endpoint of a remote Playwright browser server. Overridden to `ws://browser:3001` in `docker-compose.prod.yml` for Docker networking. Connects to remote Chromium instead of launching locally.
- `BROWSER_VISIBLE` (default: `false`, set `true` for headed Chromium with slowMo). Overrides `BROWSER_WS_ENDPOINT` and launches Chromium locally (Docker can't render a visible window).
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

Concurrent pipelines for the same token are prevented via a Valkey key (`pipeline:running:{address}`) with a 120s TTL — if a second request arrives while extraction is in progress, it returns cached token data instead of starting a duplicate run.

**Qualty Sprinter (quick scan):** A separate, lighter pipeline that only crawls the token's website (via Playwright) to check for CA presence and Twitter/X link consistency. No claim extraction, no browser agent verification. Results are cached in the `sprints` table (PostgreSQL). Concurrent crawls for the same token are prevented via a Valkey key (`sprint:running:{address}`) with a 120s TTL. The frontend has a dedicated route (`/dashboard/quick-scan/$address`) with its own page and lifecycle, fully decoupled from the full-scan pipeline.

**Best verdicts:** When returning results, the pipeline checks all previous verification runs for the same token. If any historical run returned `verified` for a claim, that verdict is shown instead of the latest run's potentially flaky result. Only `verified` is sticky — `larp` and other statuses always use the latest run. The `allClaimsVerified` check uses the latest run only.

**SSE protocol:** Stages 1+2 stream responses as Server-Sent Events. The backend `withSse()` helper (in `utils/sse.ts`) sends events in this format:
- `{ type: "log", message: string }` — progress messages displayed to the user during processing
- `{ type: "result", data: T }` — final payload, sent once at the end

The frontend `sseRequest<T>()` helper (in `api/sse.ts`) parses these events, forwards logs via an `onLog` callback, and resolves with the `result` data.

**Backend (`backend/src/`):**

NestJS with dependency injection. The backend uses a **feature module** architecture — each domain concept (token, claim, verification, queue, etc.) has its own top-level folder containing its module, services, entities, repositories, and controller. `AppModule` is a slim root that imports feature modules. The backend uses decorators (`experimentalDecorators` + `emitDecoratorMetadata` enabled in tsconfig).

- `main.ts` — Nest bootstrap, CORS config, global prefix (`api/v1`), global pipes and filters.
- `app.module.ts` — Slim root module that imports all feature modules. No loose providers or controllers beyond `HealthController`, `MetricsController`, `BrowserLifecycleService`, and `LangfuseLifecycleService`.
- `config.ts` — Centralized typed config object (`CONFIG`). Imports `load-env.ts`, then reads all env vars once at module load time. Typed interfaces per section (`AppConfig`, `DbConfig`, `ValkeyConfig`, `QueueConfig`, etc.). Services import `CONFIG` instead of reading `process.env` directly. Also exports `requireEnv()` for vars that must be set.

**Feature modules (top-level folders, each with barrel `index.ts`):**

- `token/` — Token metadata fetching + persistence. `token.module.ts` registers `TokenEntity` with `TypeORM.forFeature()`, provides `TokenRepository`, `TokenService`, `TokenMetadataService`, exports `TokenService` and `TokenMetadataService`. `token.service.ts` is the persistence layer: `findCached()`, `save()`, `getTwitterProfile()`, `updateTwitterProfile()`. `token-metadata.service.ts` handles DexScreener + pump.fun fetch logic (external API calls). `token.entity.ts` defines the `tokens` table. `token.repository.ts` wraps TypeORM operations.
- `claim/` — Claim extraction, verdicts, and best-verdict aggregation. `claim.module.ts` registers `ClaimEntity` and `ClaimVerdictEntity`, imports `TwitterAgentModule`, provides repositories + `ClaimService`, exports `ClaimService`. `claim.service.ts` handles claim lookup (`findByToken()`), verdict persistence (`saveVerdicts()`), best-verdict aggregation (`findBestVerdicts()`), and best-verdict enrichment (`enrichWithBestVerdicts()` — shared by pipeline and public API). `claim.entity.ts` defines claims (belong to Token, not Verification) with `@BeforeInsert`/`@BeforeUpdate` lifecycle hooks for lane normalization. `claim-verdict.entity.ts` tracks per-run verdicts for each claim.
- `verification/` — Verification run lifecycle + BullMQ processor. `verification.module.ts` registers `VerificationEntity`, imports `ClaimModule`, provides `VerificationRepository`, `VerificationService`, `VerificationProcessor`, exports `VerificationService`. `verification.service.ts` manages run lifecycle: `findLatest()`, `createRun()`, `saveResults()`, `verify()` (browser agent with queue support), and `getVerifiedVerdicts()` (shared lookup for "find latest non-failed → check complete → extract verdicts"). `verification.processor.ts` is the BullMQ worker for stage 3 jobs (lives here instead of `queue/` to avoid circular deps).
- `verification-pipeline/` — Pipeline orchestrator + HTTP controller + report image. `verification-pipeline.module.ts` imports `TokenModule`, `ClaimModule`, `VerificationModule`, `QueueModule`, `ThrottlerModule`. `verification-pipeline.service.ts` is the cache-aware orchestrator that checks DB at each stage, only runs what's missing, and enriches results with best historical verdicts. `verification.controller.ts` handles `POST /api/v1/verifications/:address` (SSE), `GET .../status`, `GET .../report-image`. `report-image.service.ts` generates server-side PNG report cards via `@resvg/resvg-js`. `verification-pipeline.dto.ts` is the `:address` route param DTO.
- `queue/` — BullMQ queue operations + controller + time estimator. `queue.module.ts` registers `BullModule.forRoot()` + `BullModule.registerQueue()`, imports `TokenModule`, provides `QueueService`, `QueueTimeEstimatorService`, `QueueController`, exports `BullModule` + `QueueService`. `queue.service.ts` handles enqueue (with deduplication), queue status, job status. `queue.controller.ts` handles `GET /api/v1/queue` and `GET .../jobs/:jobId`. `queue.types.ts` defines job data, progress, and response interfaces.
- `llm/` — Provider-agnostic LLM service layer. `types.ts` defines the abstract `LlmService` class (doubles as a NestJS DI token), `TokenUsage`, `LlmStructuredCallOptions`, and `LlmStructuredResult` interfaces. `llm.module.ts` maps `LlmService` → `AnthropicLlmService` (swap `useClass` to switch providers). `anthropic/anthropic-llm.service.ts` implements structured output via `messages.parse()` + `zodOutputFormat()`, with SDK-level retry and timeout. `anthropic/pricing.ts` has a model pricing registry (`MODEL_PRICING`) and `computeCost()` for USD cost computation from raw API usage (handles cache write/read tokens). Barrel export via `index.ts`.
- `twitter-agent/` — NestJS module for the claim extraction pipeline. Imports `LlmModule` for the LLM dependency. `twitter-agent.service.ts` orchestrates: extract handle → `SocialDataService.fetchProfile()` → `SocialDataService.fetchAllTweets()` → `LlmService.callStructured()` with `ClaimExtractionResponseSchema`. `social-data.service.ts` wraps the SocialData.tools API using axios + axios-retry. `claim-extraction.prompt.ts` exports the system prompt and `buildUserMessage()`. `utils.ts` has pure helpers: `extractHandle()` and `deduplicateTweets()`. `types.ts` defines SocialData response types and the `ClaimExtractionResponseSchema` Zod schema.
- `sprinter/` — Fast website scanner (Qualty Sprinter). Crawls a token's website with Playwright to check for CA presence and Twitter/X link consistency. Results are cached in PostgreSQL (`SprintEntity` with UUID PK). `sprinter.module.ts` registers `SprintEntity` with `TypeORM.forFeature()`, imports `TokenModule` + `ValkeyModule`, provides `CrawlService`, `SprinterService`, `SprintRepository`. `sprinter.service.ts` orchestrates: resolve token → check cache → check Valkey in-flight lock → crawl → persist. `crawl.service.ts` manages the Playwright browser lifecycle and parallel tab crawling. `sprint.entity.ts` defines the `sprints` table (UUID PK doubles as log correlation ID). `sprint.repository.ts` wraps `findLatestByAddress()` and `save()`. Pure crawl helpers live in `sprinter/utils/` (`crawl-helpers.ts`, `normalize.ts`). `sprinter.controller.ts` handles `POST /api/v1/sprint/:address?force=true` (SSE).
- `public-api/` — Read-only public API for token data. `public-api.module.ts` imports `TokenModule`, `ClaimModule`, `VerificationModule`, `SprinterModule`. `public-api.service.ts` composes token metadata, verification status, and quick scan results into a single response via `getTokenData()`. `public-api.controller.ts` handles `GET /api/v1/tokens/:address`.

**Non-module services (still in `services/`):**

- `services/browser-agent/` — Browser agent package (Playwright + Claude verification). Multi-agent: Orchestrator → Preflight → Investigator → Judge. Entry: `browser-agent.service.ts`. Includes claim classification, cost governance, and wallet integration. Logger (`logger.ts`) provides `VLog` interface with `log()`, `section()`, `logStructured()` methods — `VerifyLogger` for run-level logging, `ClaimLogger` for per-claim `[CN]`-prefixed logging. When running inside a queue job, `VerifyLogger` receives a `jobId` and prefixes all lines with `[job:<id>]` for log correlation across concurrent jobs.
- `services/browser/browser.runtime.ts` — Playwright browser singleton runtime.
- `services/browser/browser-lifecycle.service.ts` — Application shutdown cleanup for Chromium + wallet recovery.
- `services/langfuse-lifecycle.service.ts` — Langfuse observability initialization and graceful shutdown.

**Infrastructure controllers (in `infrastructure/controllers/`):**

- `infrastructure/controllers/health.controller.ts` — `GET /api/v1/health` health check.
- `infrastructure/controllers/metrics.controller.ts` — `GET /api/v1/metrics` Prometheus metrics.

**Infrastructure (`infrastructure/`):**

- `controllers/` — Infrastructure controllers registered directly in `AppModule`: `health.controller.ts` (health check), `metrics.controller.ts` (Prometheus metrics).
- `dynamodb/` — DynamoDB client lifecycle (`dynamodb-client.service.ts`), generic table abstraction (`dynamodb-table.ts`), and `DynamoDBModule` with `forRoot()` / `forFeature()` static methods. `dynamodb.tokens.ts` defines injection tokens.
- `valkey/` — `ValkeyModule` provides `ValkeyService` for app-level cache operations (pipeline locks, future caching). Separate from BullMQ's internal connections. `valkey.service.ts` manages the ioredis client lifecycle.
- `persistence/` — TypeORM connection config only (no entities or repositories). `typeorm.config.ts` has DB connection config, `data-source.ts` is for CLI migrations, `persistence.module.ts` registers `TypeORM.forRoot()`. Entity imports in `typeorm.config.ts` point to feature module locations. `migrations/` has auto-generated + hand-written migrations.
- `metrics/prometheus.ts` — prom-client `Registry` singleton with `backend_` prefix. `metrics/metrics.ts` — `MetricsRecorder` singleton with domain metrics.
- `http/http-metrics.ts` — HTTP metrics facades and route normalization. `http/http-metrics.interceptor.ts` — global request duration interceptor. `http/global-exception.filter.ts` — global exception filter for non-SSE routes. `http/api-validation.pipe.ts` — global DTO validation.

**Shared code:**

- `types/` — Shared backend types: `token.ts`, `twitter.ts`, `verification.ts`, `verification-pipeline.ts`, `claim.ts`, `cost.ts`, `common.ts`, `dexscreener.ts`, `pumpfun.ts`. `claim.ts` defines `ClaimPlatform` enum, `ClaimLane` type, `CLAIM_LANES` const, `ExtractedClaimSchema` (Zod), `ExtractedClaim` (inferred type), and `normalizeLanes()` — a pure function enforcing lane invariants (`wallet-transact` implies `wallet-connect`, non-web platform implies `external-platform`).
- `utils/domain.ts` — Domain classification helper (`runDomainCheck`).
- `utils/ipfs.ts` — IPFS URL parsing and gateway rewriting (`extractIpfsPath`, `rewriteIpfsUrl`, `IPFS_GATEWAYS`). Used by both `TokenMetadataService` and `ReportImageService`.
- `utils/parsing.ts` — Typed parsing helpers (`parseInt`, `parseClampedFloat`, `readPositiveIntEnv`, `readBoundedFloatEnv`).
- `utils/sse.ts` — SSE stream helper + `withSse()` wrapper for automatic error handling.
- `utils/twitter.ts` — Shared twitter handle display helper (`toDisplayHandle`).
- `utils/load-env.ts` — Dotenv loading (imported as side-effect by `config.ts`).
- `utils/langfuse.ts` — Langfuse client singleton and helper functions.

**Database:**

TypeORM with PostgreSQL. SnakeNamingStrategy converts camelCase properties to snake_case columns.

Entities and repositories live in their feature modules (not in `infrastructure/persistence/`):
- `token/token.entity.ts` — `tokens` table: address (PK), symbol, name, image, marketCap, liquidity, dexUrl, telegram, websites (jsonb), website, twitterUrl, twitterHandle, twitterBio, twitterFollowers. One-to-many with verifications. Has `toToken()` and `toTwitterProfile()` conversion methods.
- `verification/verification.entity.ts` — `verifications` table: id (PK auto), tweetsUsed (jsonb), cost (jsonb), verificationMetadata (jsonb). Many-to-one FK to tokens, one-to-many with claims. Has `allClaimsVerified` getter and `toVerificationResult()` conversion method.
- `claim/claim.entity.ts` — `claims` table: id (PK auto), position, claim, passCondition, platform (enum `ClaimPlatform`), lanes (jsonb, nullable `ClaimLane[]`). Many-to-one FK to tokens, one-to-many with claim verdicts. Has `@BeforeInsert`/`@BeforeUpdate` lifecycle hooks that call `normalizeLanes()` to enforce lane invariants at the DB boundary. Has `toExtractedClaim()` conversion method.
- `token/token.repository.ts` — `saveToken()`, `findByAddress()`, `updateTwitterProfile()`.
- `verification/verification.repository.ts` — `findLatestByAddress()`, `createForToken()`, `saveVerificationMetadata()`.
- `claim/claim.repository.ts` — `updateClaimVerdicts()`.
- `claim/claim-verdict.repository.ts` — `findAllForToken()` (used by best-verdict aggregation).
- `sprinter/sprint.entity.ts` — `sprints` table: id (UUID PK, doubles as log correlation ID), checks (jsonb), pagesVisited (jsonb), siteUnreachable, durationMs, error, domainCheckResult (jsonb). Many-to-one FK to tokens (CASCADE delete). Has `toSprintResult()` conversion method.
- `sprinter/sprint.repository.ts` — `findLatestByAddress()`, `save()`.

Connection config remains in `infrastructure/persistence/`:
- `typeorm.config.ts` — DB connection config. Entity imports point to feature module paths (`../../token/token.entity`, etc.).
- `data-source.ts` — DataSource for CLI-based migrations.
- `persistence.module.ts` — Registers `TypeORM.forRoot()` only (no entities or repositories — those are registered via `TypeORM.forFeature()` in each feature module).
- `migrations/` — TypeORM auto-generated + hand-written migrations.

**Frontend (`frontend/src/`):**

React + Vite + Tailwind CSS v4 + TanStack Router (file-based routing) + TanStack Query (mutations + queries) + Zustand (global state for verification lifecycle).

- **Routing:** TanStack Router with file-based route generation. Routes live in `routes/`, auto-generated tree in `routeTree.gen.ts`. The Vite plugin (`@tanstack/router-plugin/vite`) regenerates the route tree on file changes.
  - `routes/__root.tsx` — Root route, renders `RootLayout`
  - `routes/index.tsx` — Landing page (renders `LandingPage`)
  - `routes/dashboard/index.tsx` — Dashboard home page
  - `routes/dashboard/$address.tsx` — Full scan verification details for a token (supports `?force=true` query param via `validateSearch`)
  - `routes/dashboard/quick-scan/$address.tsx` — Qualty Sprinter quick scan for a token (supports `?force=true` query param via `validateSearch`)
  - `routes/docs.tsx` — Documentation page
  - `routes/waitlist.tsx` — Waitlist page (renders `WaitlistPage`)
- **Layouts:** `layouts/RootLayout.tsx` — Shared layout with top nav, footer, background spheres
- **Pages:**
  - `pages/LandingPage.tsx` — Marketing landing page with address input CTA
  - `pages/DashboardPage.tsx` — Dashboard home: mode toggle + address input, navigates to `/dashboard/$address` (full scan) or `/dashboard/quick-scan/$address` (sprinter)
  - `pages/VerificationDetailsPage.tsx` — Full scan verification results for a specific token (stages 1+2 via SSE, stage 3 via job polling). Includes export dialog that displays a server-generated PNG report card (preloaded before dialog opens), with copy-to-clipboard and blob-based download.
  - `pages/QuickScanPage.tsx` — Qualty Sprinter quick scan page. Runs the sprinter lifecycle independently (no queue, no browser verification). Displays TokenCard + SprintResultsPanel + activity logs.
  - `pages/DocsPage.tsx` — Documentation viewer
  - `pages/WaitlistPage.tsx` — Waitlist page: composes Hero → Problem → Solution → HowItWorks → EarlyAccess sections
- **Features:** Feature-based organization under `features/`:
  - `features/verification/` — Verification pipeline components, hooks, and state:
    - `store.ts` — Zustand global store for verification lifecycle state. Both the full-scan lifecycle hook and QuickScanPage sync their computed state here via `sync()`; components read individual fields via selectors (`useVerificationStore(s => s.field)`) to avoid unnecessary re-renders. `reset()` clears state on address change. Scan mode is implicit from the route (no `mode` field in the store).
    - `hooks/useVerificationLifecycle.ts` — Orchestrates the full-scan verification lifecycle. Wires status polling, SSE extraction, and job polling into one hook. Manages side effects (URL cleanup, SSE triggering, cache patching) and syncs all derived state to the Zustand store. Returns `void` — components read from the store.
    - `hooks/useSprinterLifecycle.ts` — Independent sprinter lifecycle hook. Runs the quick scan via SSE (no queue, no job polling). Used by `QuickScanPage`. Accepts `force` parameter to bypass server-side cache.
    - `hooks/useExtractAndEnqueue.ts` — Runs stages 1+2 (SSE mutation), returns pipeline result with `jobId`
    - `hooks/useJobStatus.ts` — Polls a BullMQ job by ID until completion
    - `hooks/useVerificationStatus.ts` — Polls `GET /verifications/:address/status` for lifecycle state
    - `components/VerificationForm.tsx` — Address input with mode toggle (Full Scan / Qualty Sprinter) and force re-verify option. Mode toggle navigates between routes (`/dashboard/$address` ↔ `/dashboard/quick-scan/$address`). Accepts `currentMode` prop from the page, optional `onVerify` for pages without a lifecycle hook, and optional `onModeChange` for the dashboard home (where there's no address to navigate with yet).
    - `components/VerificationStatusAlerts.tsx` — Contextual alert banners (loading, remote processing, SSE errors). Reads directly from the store.
    - `components/JobStatusCard.tsx` — Queue job progress card. Reads `jobId`, `jobData`, `isQueued`, `isCompleted` from the store. Self-manages visibility.
    - `components/TokenCard.tsx`, `TwitterClaims.tsx`, `VerificationResultsPanel.tsx`, `DomainBadge.tsx`, `DrainerWarning.tsx`, `NoSocialsNotice.tsx`
  - `features/queue/` — Queue status display:
    - `hooks/useQueueStatus.ts` — Polls `GET /api/v1/queue` every 5s
  - `features/dashboard/` — Dashboard page sections:
    - `components/DashboardQueueSection.tsx`, `DashboardActivityPanel.tsx` (reads pipeline state from Zustand store), `DashboardSurface.tsx`
  - `features/landing/` — Landing page sections:
    - `components/CtaBanner.tsx`, `HowItWorks.tsx`, `AudienceSelector.tsx`, `ProblemsSolved.tsx`
  - `features/waitlist/` — Waitlist page sections and forms:
    - `validation.ts` — Zod schemas for waitlist forms (`waitlistSchema` for the full form, `emailSchema` for the Hero email-only input). Uses `z.string().pipe(z.email())` for email validation (Zod 4 non-deprecated pattern).
    - `components/Hero.tsx` — Hero section layout (renders `HeroEmailForm`)
    - `components/HeroEmailForm.tsx` — Email-only form with Zod validation. Dispatches `EMAIL_SUBMITTED_EVENT` custom DOM event and scrolls to `#early-access` on submit.
    - `components/WaitlistForm.tsx` — Full waitlist form (email, X handle, project name, feature checklist). Zod validation per-field on blur and full-form on submit. Listens for `EMAIL_SUBMITTED_EVENT` to pre-fill email and auto-focus X handle. Normalizes X handle (strips leading `@`) before submission.
    - `components/EarlyAccess.tsx` — Section wrapper with header, renders `WaitlistForm`
    - `components/Problem.tsx`, `Solution.tsx`, `HowItWorks.tsx`
  - `features/docs/` — Documentation viewer:
    - `components/DocsContentArea.tsx`, `DocsSidebar.tsx`
- **Shared components:** `components/ui/` (shadcn/ui: button, card, input, badge, tooltip, etc.), `components/navigation/` (`SiteTopNav.tsx`, `SiteFooter.tsx`), `components/social/SocialIconLink.tsx`, plus these extracted shared components:
  - `components/CopyableAddress.tsx` — Shortened address with click-to-copy + emerald checkmark flash. Accepts `iconClassName` for size overrides. Used in `TokenCard` and `DashboardQueueSection`.
  - `components/TokenImage.tsx` — Token avatar with automatic fallback to symbol initials. Size presets: `"sm"` (32px) and `"md"` (44px). Handles broken image URLs via `onError`.
  - `components/StatusBadge.tsx` — Pill-shaped status badge with color variants (`success`, `danger`, `muted`, `purple`, `purple-active`). Used by `DashboardQueueSection` (queue job statuses) and `VerificationResultsPanel` (claim verdict statuses).
  - `components/SectionPanel.tsx` — Reusable section card with dot + uppercase title + optional divider. Props: `title`, `dotColor` (`"muted"` | `"purple"`), `hasDivider`. Used for placeholder/empty states across dashboard and verification pages.
- **API layer:** `api/sse.ts` (SSE stream client), `api/endpoints/verify-token.ts`, `api/endpoints/sprint.ts` (`sprintToken(address, force, onLog)`), `api/endpoints/queue.ts` (`fetchQueueStatus`, `fetchJobStatus`), `api/endpoints/verification-status.ts` (`fetchVerificationStatus`), `api/types/` (response types: `token.ts`, `twitter.ts`, `verification.ts`, `verification-pipeline.ts`, `claim.ts`, `queue.ts`, `sprinter.ts`). Barrel export from `api/index.ts`.
- **Constants:** `constants/api.ts` — API URL constants (`VITE_API_BASE_URL` default: `http://localhost:3000/api/v1`, `VITE_GOOGLE_SHEETS_WEBHOOK_URL` for waitlist form submissions)
- **Utils:** `utils/string.ts` — Display helpers (cleanUrl, shortenAddress, formatUsd, formatDuration). `utils/validation.ts` — Generic Zod `validateField(schema, value)` helper that returns the first error message or `null`.
- **Styles:** `index.css` — Tailwind v4 `@import` + `@theme` with brand colors and animations

**Dev setup:** Frontend (5173) calls backend (3000) directly via `VITE_API_BASE_URL`. Both run via `concurrently`. Local services (Postgres, Valkey) run via `docker-compose.yml`.
**Prod setup:** Both services are Dockerized and deployed to a VPS via `docker-compose.prod.yml`. Watchtower auto-pulls new images from GHCR. Deploy scripts (`scripts/deploy.sh`, `deploy-backend.sh`, `deploy-frontend.sh`) build images locally and push to GHCR. Frontend deploy sources `frontend/.env.production` for build args (`VITE_API_BASE_URL`, `VITE_GOOGLE_SHEETS_WEBHOOK_URL`). Backend env vars are SCP'd from `backend/.env` to the VPS (note: `backend/.env.local` is local-only and not deployed — used for local Langfuse keys that differ from prod).

## Lint Rules

**Never add `eslint-disable` comments to fix lint errors.** Always fix the underlying code issue instead. The only exception is when the user explicitly asks for a disable comment. When a pre-commit hook fails due to lint errors, fix the actual code and re-commit — don't suppress warnings.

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
- Entities and repositories live in their feature module folders (e.g. `token/token.entity.ts`, `claim/claim.repository.ts`). Each feature module registers its entities via `TypeORM.forFeature([Entity])`. `PersistenceModule` only handles `TypeORM.forRoot()`.
- **Always auto-generate migrations** with `npm run migration:generate`, then hand-edit on top only if the generated SQL needs adjustment (e.g. enum additions). Never hand-write migrations from scratch. Run with `npm run migration:run`. **Enum exception:** TypeORM's auto-generator produces destructive drop+recreate SQL for enum changes. After auto-generating, replace the enum SQL with `ALTER TYPE ... ADD VALUE IF NOT EXISTS` — it's non-destructive and idempotent. See `1772500000000-add-broken-status.ts` for the pattern.
- Migration timestamps must reflect actual execution order. A migration that adds an enum value must have a timestamp *after* the migration that creates that enum.
- All new nullable columns should use `nullable: true` in the `@Column` decorator and `?: T | null` in TypeScript.
- Entities have conversion methods (`toToken()`, `toTwitterProfile()`, `toClaimVerdict()`, `toVerificationResult()`) to map nullable DB columns to clean optional interfaces. Use `?? undefined` for nullable → optional, `?? []` for nullable arrays.

**Service layering:**
- Pipeline orchestrator (`VerificationPipelineService`) → domain services (`TokenService`, `ClaimService`, `VerificationService`) → repositories → TypeORM.
- `TokenMetadataService` is for external API fetching only (DexScreener, pump.fun). `TokenService` handles DB persistence.
- Services should not skip layers (e.g. don't call repositories directly from the pipeline service).

**NestJS module pattern:**
- Every domain concept is a NestJS feature module in its own top-level folder (e.g. `token/`, `claim/`, `verification/`). Each module registers its entities via `TypeORM.forFeature()`, encapsulates its providers (services, repositories), and explicitly exports what consumers need. Domain controllers live in their module folder (e.g. `verification-pipeline/verification.controller.ts`, `queue/queue.controller.ts`), not in a shared `controllers/` folder.
- `AppModule` is a slim root that only imports feature modules + `ThrottlerModule`. No loose providers beyond lifecycle services (`BrowserLifecycleService`, `LangfuseLifecycleService`) and infrastructure controllers (`HealthController`, `MetricsController` from `infrastructure/controllers/`).
- Each feature module has a barrel `index.ts` that re-exports the module class and any types needed by consumers.
- The `LlmService` abstract class doubles as a NestJS DI token — consumers inject `LlmService`, the module maps it to the concrete provider (`AnthropicLlmService`). Swapping providers is a one-line `useClass` change in `LlmModule`.
- Modules import other modules (e.g. `TwitterAgentModule` imports `LlmModule`), not individual services. This keeps the dependency graph clean.
- External API services (e.g. `SocialDataService`) use axios + axios-retry for automatic retry with exponential backoff, instead of custom retry wrappers.

**Module dependency graph (no circular deps — all arrows point one direction):**
```
AppModule
├── PersistenceModule (TypeORM.forRoot only)
├── DynamoDBModule.forRoot()
├── LlmModule
├── TwitterAgentModule → LlmModule
├── TokenModule → TypeORM.forFeature([TokenEntity])
├── ClaimModule → TwitterAgentModule, TypeORM.forFeature([ClaimEntity, ClaimVerdictEntity])
├── QueueModule → TokenModule
├── VerificationModule → ClaimModule
├── ValkeyModule
├── SprinterModule → TokenModule, ValkeyModule, TypeORM.forFeature([SprintEntity])
├── VerificationPipelineModule → TokenModule, ClaimModule, VerificationModule, QueueModule, ValkeyModule
├── PublicApiModule → TokenModule, ClaimModule, VerificationModule, SprinterModule
└── ThrottlerModule
```

**Logging:**
- Always use NestJS `Logger` instead of `console.log`/`console.warn`/`console.error`. The test setup silences Logger via `Logger.overrideLogger(false)`, but raw `console.*` calls leak into test output.
- Injectable services use an instance logger: `private readonly logger = new Logger(MyService.name)`.
- Standalone modules (non-class files like `browser.runtime.ts`, `langfuse.ts`, `sse.ts`) use a module-scope logger: `const logger = new Logger('ModuleName')`.
- The only exception is `main.ts`, which runs before the NestJS context exists and uses `console.log` directly.

**Testing conventions:**
- **Backend:** Jest 30 + ts-jest. Tests live in `backend/tests/` with pattern `**/*.test.ts`, structured to mirror source modules (`tests/token/`, `tests/claim/`, `tests/verification/`, `tests/queue/`, `tests/llm/`, `tests/twitter-agent/`, `tests/verification-pipeline/`, `tests/browser-agent/`, `tests/utils/`, `tests/http-metrics/`). Global setup in `backend/tests/setup.ts` silences NestJS Logger and dotenv notices.
- **Coverage:** V8 provider (`coverageProvider: 'v8'` in `jest.config.ts`). V8 measures coverage at the engine level, so TypeORM decorator arrow callbacks don't show up as uncovered lines. Target: 100% line coverage, ~99%+ branch coverage on all non-excluded files. Excluded: browser-agent, browser runtime, infrastructure lifecycle (DynamoDB, Valkey, Langfuse), NestJS wiring (module files, controllers, DTOs, barrel index files), config, types.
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
- LLM: Provider-agnostic `LlmService` with Anthropic implementation. Uses `messages.parse()` + `zodOutputFormat()` for structured output (Zod schema validation built into the API call). Default model: `claude-sonnet-4-5-20250929` (configurable via `CLAIM_EXTRACTION_MODEL`). Cost computed from `MODEL_PRICING` registry in `llm/anthropic/pricing.ts`.
- Solana-only — every address is treated as a Solana token (no chain detection)
- Domain blocklists in `utils/domain.ts` are core business logic — social domains, aggregator domains, free builder suffixes, and developer platform suffixes
- TypeScript strict mode enabled in both packages; backend targets ES2022 (CommonJS), frontend targets ES2020 (ESNext/bundler)
- Server runs on port 3000 (configurable via PORT env var)
- Tailwind CSS v4 — uses `@import "tailwindcss"` + `@theme` block in `index.css` (not tailwind.config.js). Vite plugin: `@tailwindcss/vite`
- Brand color: `#9c48e2` (purple), available as `bg-brand`, `text-brand`, etc.
- Surface colors: `surface-0` through `surface-3` for dark theme layering
- Components use `React.FC<Props>` arrow function pattern with named exports
- Prettier (printWidth: 120) + ESLint configured per service
- Frontend uses `prettier-plugin-tailwindcss` for class sorting and `prettier-plugin-classnames` for class wrapping
- Browser agent tools live in `services/browser-agent/tools/` — each tool is a separate file registered in `tools/registry.ts`
- Report image generation uses `@resvg/resvg-js` (Rust-based SVG→PNG renderer) with bundled TTF fonts (JetBrains Mono + Sora). Static assets in `backend/src/assets/` are copied to `dist/` via `nest-cli.json` `compilerOptions.assets`.
- Rate limiting uses `@nestjs/throttler` — global defaults in `ThrottlerModule.forRoot()`, enforced only on endpoints that apply `@UseGuards(ThrottlerGuard)` + `@Throttle()` (currently just the report-image endpoint).
- Frontend form validation uses Zod schemas directly (no react-hook-form). Schemas live in feature folders (e.g. `features/waitlist/validation.ts`). The generic `validateField()` helper in `utils/validation.ts` validates individual field values against any Zod schema.
- SiteTopNav mobile breakpoint is `md:` (768px) — desktop nav items, Dashboard CTA, and mobile hamburger toggle all switch at `md:`.
- Base `Input` component uses `focus-visible:ring-0` — consumers control focus borders via `focus-visible:border-*` classes (e.g. `focus-visible:border-brand`).
