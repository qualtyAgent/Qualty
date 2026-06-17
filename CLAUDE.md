# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Detailed coding conventions, architecture patterns, and testing guidelines are in `.claude/rules/`.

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
└── backend/                   # NestJS API server (port 3000) + monitor process (port 3002)
    ├── Dockerfile
    ├── package.json
    ├── nest-cli.json
    ├── tsconfig.json
    ├── eslint.config.mjs
    └── src/
        ├── main.ts            # API backend entry point (port 3000)
        ├── monitor-main.ts    # Monitor process entry point (port 3002)
        ├── app.module.ts      # API backend root module — imports feature modules only
        ├── monitor-app.module.ts  # Monitor process root module — PersistenceModule + ValkeyModule + MonitorModule
        ├── config.ts          # Centralized typed config (reads all env vars)
        ├── assets/            # Static files copied to dist/ by nest build
        │   ├── fonts/         # TTF fonts for report image generation (JetBrains Mono, Sora)
        │   └── images/        # Background images (report_card.png)
        │
        │── token/             # Token metadata fetching + persistence
        │── claim/             # Claim extraction, verdicts, best-verdict aggregation
        │── verification/      # Verification run lifecycle + BullMQ processor
        │── verification-pipeline/  # Pipeline orchestrator + HTTP controller + report image
        │── public-api/        # Versioned public API (v1 + v2) with Swagger docs
        │── queue/             # BullMQ queue operations + controller + time estimator
        │── llm/               # Provider-agnostic LLM service (abstract + Anthropic impl)
        │── twitter-agent/     # NestJS module: SocialData + LLM claim extraction
        │── sprinter/          # Fast website scanner (CA + socials checks)
        │── monitor/           # Monitor process: PumpPortal feed, trade watching, verification trigger
        │── monitor-api/       # API backend: REST endpoints, WebSocket gateway, Pub/Sub, retry
        │── monitor-infrastructure/  # Shared persistence, stats counters, mcap cache for monitor
        │── discord/           # Discord webhook notifications for monitor verifications
        │
        │── common/            # Shared DTOs (AddressParamDto)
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
        │   └── persistence/   # Drizzle connection provider + migration config
        ├── types/
        └── utils/
```

## Commands

```bash
# Development
npm run dev              # Start all three: API backend (3000) + frontend (5173) + monitor (3002)
npm run server:dev       # Start NestJS API backend only (nest start --watch)
npm run client:dev       # Start Vite React frontend only
npm run monitor:dev      # Start monitor process only (nest start --watch --entryFile monitor-main)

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

Secrets are managed in [Doppler](https://doppler.com) — one project (`qualty`) with `dev` and `prd` configs. The npm scripts (`server:dev`, `monitor:dev`, `server:start`) wrap themselves with `doppler run --` automatically; only `docker compose` commands still need an explicit `doppler run --` prefix locally.

`utils/load-env.ts` still loads `.env` / `.env.local` files as a fallback if Doppler isn't running, but the canonical source of truth is Doppler. The `dev` config has local-friendly values (e.g. `DB_HOST=localhost`, `DB_USER_NAME=postgres`).

**Production (Docker):** the VPS runs `./scripts/sync-env.sh` to download the `prd` config into `.env`. `docker-compose.prod.yml` reads that `.env` for Compose interpolation and `env_file` injection. To update secrets in prod: change them in the Doppler dashboard, SSH to the VPS, run `./scripts/sync-env.sh`, then `docker compose -f docker-compose.prod.yml up -d`.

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
- `VERIFY_WORKER_CONCURRENCY` (default: `5`) — BullMQ worker concurrency
- `VERIFY_JOB_ATTEMPTS` (default: `3`) — Max attempts per job (includes retries from stalled deploys)

**Browser agent:**
- `BROWSER_WS_ENDPOINT` (default: `ws://localhost:3001`) — WebSocket endpoint of a remote Playwright browser server. Overridden to `ws://browser:3001` in `docker-compose.prod.yml` for Docker networking. Connects to remote Chromium instead of launching locally.
- `BROWSER_VISIBLE` (default: `false`, set `true` for headed Chromium with slowMo). Overrides `BROWSER_WS_ENDPOINT` and launches Chromium locally (Docker can't render a visible window).
- `HELIUS_RPC_URL` (optional) — Solana RPC endpoint for wallet operations
- `FUNDER_PRIVATE_KEY` (optional) — Funder wallet private key for on-chain operations

**Email auth (browser agent):**
- `AGENTMAIL_API_KEY` (optional) — AgentMail API key for email auth during browser agent verification

**Langfuse (observability):**
- `LANGFUSE_SECRET_KEY` (optional)
- `LANGFUSE_PUBLIC_KEY` (optional)
- `LANGFUSE_BASE_URL` (default: `http://localhost:9092`)
- `LANGFUSE_SAMPLE_RATE` (optional) — Tracing sample rate, clamped to [0, 1]
- `LANGFUSE_ENVIRONMENT` (default: `NODE_ENV` or `development`)

**Twitter agent:**
- `CLAIM_EXTRACTION_MODEL` (default: `claude-sonnet-4-5-20250929`) — Anthropic model ID for claim extraction
- `CLAIM_EXTRACTION_TEMPERATURE` (default: `0`) — LLM temperature for claim extraction, clamped to [0, 1]

**Discord:**
- `DISCORD_WEBHOOK_URL` (optional) — Discord webhook URL for verification notifications. When set, the backend sends a rich embed to this webhook after each monitor-triggered verification completes.
- `DISCORD_ALERT_WEBHOOK_URL` (optional) — Separate Discord webhook URL for dev-facing service alerts (e.g. SocialData credit exhaustion). When set, the backend posts a minimal red-bordered embed at most once per hour per alert type — alerts are deduped via the Valkey key `alert:socialdata-down` (3600s TTL). Leave unset in dev to silently skip alerts. While an outage is active, the pipeline also refreshes a separate Valkey key `socialdata:outage-active` (300s TTL) which the public API reads to surface `service_error` to non-SSE consumers like the browser extension.

**Monitor process:**
- `MONITOR_PORT` (default: `3002`) — Port for the standalone monitor process
- `MONITOR_API_BASE_URL` (default: `http://localhost:3000`) — Base URL of the API backend. The monitor calls this to trigger the verification pipeline via HTTP. In Docker: `http://backend:3000`.
- `MONITOR_INTERNAL_SECRET` — **required** — shared secret for the internal pipeline endpoint (`X-Internal-Key` header). Must be non-empty in all environments. Set in the root `.env`.
- `PUMP_PORTAL_STALE_THRESHOLD_MS` (default: `180000`) — Force-reconnect the PumpPortal WebSocket when no events arrive for this many ms. Guards against the "silent connected" failure mode where the upstream stops pushing without dropping the TCP socket. Worst-case detection latency is `STALE_THRESHOLD + WATCHDOG_INTERVAL` (≈ 4 minutes with defaults), so transient sub-minute outages stay invisible — the fix targets multi-hour silent stalls, not flaky reconnects.
- `PUMP_PORTAL_WATCHDOG_INTERVAL_MS` (default: `60000`) — How often the staleness watchdog ticks.

**Docker (VPS only):**
- `DOCKER_GID` — **required on VPS** — GID of the Docker socket's group. Prometheus needs this to read the socket for auto-discovery. Get the value with `stat -c '%g' /var/run/docker.sock` and set it in the Doppler `prd` config, then re-run `./scripts/sync-env.sh`.

## Prod DB access (read-only)

For querying the prod DB (`qualty-prod` on `my-vps`), use the `safe-psql` wrapper rather than raw `psql`. It connects as the `ai_readonly` Postgres role (SELECT-only) and reads credentials from `~/.pg_service.conf` so the password never lands in shell history, scripts, or AI context.

**First-time setup (per machine):**
```bash
npm run setup:safe-psql
```
This symlinks `scripts/safe-psql` to `~/.local/bin/safe-psql` and pulls `AI_READONLY_DB_PASSWORD` from Doppler (`qualty` / `prd`) into `~/.pg_service.conf`. Idempotent — safe to re-run.

Prerequisites:
- Doppler CLI installed and authenticated (`doppler login`).
- `my-vps` SSH alias configured in `~/.ssh/config` (HostName, User, IdentityFile).

**Daily use:**
```bash
npm run tunnel:db                                    # start the SSH tunnel (localhost:5435 → my-vps:5432)
safe-psql larpscan-prod -c "SELECT count(*) FROM tokens;"
safe-psql larpscan-prod -tAc "SELECT id FROM tokens LIMIT 10;"
safe-psql larpscan-prod -f ./query.sql
npm run tunnel:db -- stop                            # tear it down when done
```

**Read-only by design.** The `ai_readonly` role has only `SELECT` on `public` (plus `CONNECT` + `USAGE`). `INSERT`/`UPDATE`/`DELETE`/`CREATE`/`DROP` all fail with `permission denied` at the server. The wrapper additionally rejects any flag that would redirect the connection (`-h`, `-d`, `postgres://...`, conninfo strings, positional DBNAME).

**For AI agents (Claude Code etc.):** if `safe-psql` errors with `could not connect` / `connection refused`, the SSH tunnel is down. **Do not attempt to start it.** Stop, tell the user, ask them to run `npm run tunnel:db` themselves, and wait for confirmation before retrying the query.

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
**Stage 3 runs asynchronously** — the SSE result includes a `jobId` for a BullMQ job queued in Valkey. The frontend polls `GET /api/v1/queue/jobs/:jobId` to track progress.

Cache lookup order:
1. Full cache (token + claims + all claims verified) → return instantly
2. Claims cached but not verified → skip to Stage 3
3. Token cached, extraction completed with no claims (`extractionStatus` = `no_twitter` or `no_claims`) → return `no_claims` status (terminal, no re-extraction on refresh)
4. Token cached but extraction not completed → skip to Stage 2
5. Nothing cached → full pipeline from scratch

The `tokens.extractionStatus` column (`no_twitter`, `no_claims`, `extracted`, or null) tracks stage 2 outcomes. Claims are canonical — if claims exist in the DB, the pipeline proceeds regardless of `extractionStatus` (drift tolerance). Extraction failures leave the status as null so the next visit retries.

A `?force=true` query parameter bypasses the cache and re-enqueues stage 3.

Concurrent pipelines for the same token are prevented via a Valkey key (`pipeline:running:{address}`) with a 120s TTL — if a second request arrives while extraction is in progress, it returns cached token data instead of starting a duplicate run.

**Qualty Sprinter (quick scan):** A separate, lighter pipeline that only crawls the token's website (via Playwright) to check for CA presence and Twitter/X link consistency. No claim extraction, no browser agent verification. Results are cached in the `sprints` table (PostgreSQL). Concurrent crawls for the same token are prevented via a Valkey key (`sprint:running:{address}`) with a 120s TTL. The frontend has a dedicated route (`/dashboard/quick-scan/$address`) with its own page and lifecycle, fully decoupled from the full-scan pipeline.

**Best verdicts:** When returning results, the pipeline checks all previous verification runs for the same token. If any historical run returned `verified` for a claim, that verdict is shown instead of the latest run's potentially flaky result. Only `verified` is sticky — `larp` and other statuses always use the latest run. The `allClaimsVerified` check uses the latest run only.

**SSE protocol:** Stages 1+2 stream responses as Server-Sent Events. The backend `withSse()` helper (in `utils/sse.ts`) sends events in this format:
- `{ type: "log", message: string }` — progress messages displayed to the user during processing
- `{ type: "result", data: T }` — final payload, sent once at the end

The frontend `sseRequest<T>()` helper (in `api/sse.ts`) parses these events, forwards logs via an `onLog` callback, and resolves with the `result` data.

**Two-process backend:** The backend runs as two separate processes from the same codebase:
- **API backend** (`main.ts` / `AppModule`, port 3000) — REST API, WebSocket gateway, BullMQ workers, SSE pipelines. Scales horizontally (multiple replicas behind Traefik).
- **Monitor process** (`monitor-main.ts` / `MonitorAppModule`, port 3002) — PumpPortal WebSocket connection, IPFS metadata fetch, token filtering, trade watching, mcap threshold detection. Runs as a single instance (no leader election needed — Docker restarts on crash). Triggers the API backend's verification pipeline via HTTP (`MonitorHttpClientService`) instead of running it in-process.

The monitor publishes events to Valkey Pub/Sub; API backend replicas subscribe and forward to their local WebSocket clients. The two processes share the same PostgreSQL database and Valkey instance.

**Dev setup:** Frontend (5173) calls backend (3000) directly via `VITE_API_BASE_URL`. All three processes run via `concurrently` (`npm run dev`). Local services (Postgres, Valkey) run via `docker-compose.yml`.
**Prod setup:** All services are Dockerized and deployed to a VPS via `docker-compose.prod.yml`. Watchtower auto-pulls new images from GHCR. Deploy scripts (`scripts/deploy.sh`, `deploy-backend.sh`, `deploy-frontend.sh`) build images locally and push to GHCR. Frontend deploy sources `frontend/.env.production` for build args (`VITE_API_BASE_URL`, `VITE_GOOGLE_SHEETS_WEBHOOK_URL`). Backend env vars are managed in Doppler's `prd` config; the VPS runs `./scripts/sync-env.sh` to materialize them as a `.env` file that `docker-compose.prod.yml` reads. Local-dev-only Langfuse keys live in Doppler's `dev` config, not in any committed file.

## Key Details

- DexScreener API: `https://api.dexscreener.com/tokens/v1/{chain}/{address}` — returns array of pairs, we pick highest liquidity
- SocialData API: `https://api.socialdata.tools/twitter/user/{handle}` for profile, `/twitter/user/{id}/tweets` for tweets
- LLM: Provider-agnostic `LlmService` with Anthropic implementation. Uses `messages.parse()` + `zodOutputFormat()` for structured output (Zod schema validation built into the API call). Default model: `claude-sonnet-4-5-20250929` (configurable via `CLAIM_EXTRACTION_MODEL`). Cost computed from `MODEL_PRICING` registry in `llm/anthropic/pricing.ts`.
- Solana-only — every address is treated as a Solana token (no chain detection)
- Domain blocklists in `utils/domain.ts` are core business logic — social domains, aggregator domains, free builder suffixes, and developer platform suffixes
- TypeScript strict mode enabled in both packages; backend targets ES2022 (CommonJS), frontend targets ES2020 (ESNext/bundler)
- Server runs on port 3000 (configurable via PORT env var)
- Browser agent tools live in `services/browser-agent/tools/` — each tool is a separate file registered in `tools/registry.ts`
- Report image generation uses `@resvg/resvg-js` (Rust-based SVG→PNG renderer) with bundled TTF fonts (JetBrains Mono + Sora). Static assets in `backend/src/assets/` are copied to `dist/` via `nest-cli.json` `compilerOptions.assets`.
- Rate limiting uses `@nestjs/throttler` — global defaults in `ThrottlerModule.forRoot()`, enforced only on endpoints that apply `@UseGuards(ThrottlerGuard)` + `@Throttle()` (currently just the report-image endpoint).
