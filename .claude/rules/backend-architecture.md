---
globs: "backend/**"
---

# Backend Architecture

NestJS with dependency injection. The backend uses a **feature module** architecture — each domain concept (token, claim, verification, queue, etc.) has its own top-level folder containing its module, services, schemas, converters, repositories, and controller. `AppModule` is a slim root that imports feature modules. The backend uses decorators (`experimentalDecorators` + `emitDecoratorMetadata` enabled in tsconfig).

- `main.ts` — API backend bootstrap, CORS config, global prefix (`api`), URI versioning (`defaultVersion: '1'`), Swagger docs (scoped to `PublicApiModule` at `/docs/api`), global pipes and filters, WebSocket adapter (`WsAdapter` for native `ws` library).
- `monitor-main.ts` — Monitor process bootstrap. Minimal NestJS app (no CORS, no Swagger, no WebSocket adapter). Listens on `CONFIG.app.monitorPort` (default 3002). Includes a 5-second force-exit safety net for graceful shutdown.
- `app.module.ts` — API backend root module that imports all feature modules (including `MonitorApiModule` for the lightweight monitor API). No loose providers beyond `AppLifecycleService` and infrastructure controllers.
- `monitor-app.module.ts` — Monitor process root module. Imports `PersistenceModule`, `ValkeyModule`, `MonitorModule`. Controllers: `MonitorHealthController`, `MetricsController`.
- `config.ts` — Centralized typed config object (`CONFIG`). Imports `load-env.ts`, then reads all env vars once at module load time. Typed interfaces per section (`AppConfig`, `DbConfig`, `ValkeyConfig`, `QueueConfig`, `MonitorConfig`, etc.). Services import `CONFIG` instead of reading `process.env` directly. Also exports `requireEnv()` for vars that must be set.

## Feature Modules

Each top-level folder has a barrel `index.ts`:

- `token/` — Token metadata fetching + persistence. `token.module.ts` provides `TokenRepository`, `TokenService`, `TokenMetadataService`, exports `TokenService` and `TokenMetadataService`. `token.service.ts` is the persistence layer: `findCached()`, `save()`, `getTwitterProfile()`, `updateTwitterProfile()`, `updateExtractionStatus()`. `token-metadata.service.ts` handles DexScreener + pump.fun fetch logic (external API calls). `token.schema.ts` defines the `tokens` table with `tokensExtractionStatusEnum` (`no_twitter`, `no_claims`, `extracted`). `token.converters.ts` has `toToken()` and `toTwitterProfile()`. `token.repository.ts` wraps Drizzle queries.
- `claim/` — Claim extraction, verdicts, and best-verdict aggregation. `claim.module.ts` provides repositories + `ClaimService`, exports `ClaimService`. `claim.service.ts` handles claim lookup (`findByToken()`), verdict persistence (`saveVerdicts()`), best-verdict aggregation (`findBestVerdicts()`), and best-verdict enrichment (`enrichWithBestVerdicts()` — shared by pipeline and public API). `claim.schema.ts` defines claims (belong to Token, not Verification). `claim-verdict.schema.ts` tracks per-run verdicts. `claim.converters.ts` has `toExtractedClaim()` and `toClaimVerdict()`. Lane normalization (`normalizeLanes()`) is called in the repository before insert.
- `verification/` — Verification run lifecycle + BullMQ processor. `verification.module.ts` imports `ClaimModule`, `MonitorInfrastructureModule`, `ValkeyModule`, `DiscordModule`, provides `VerificationRepository`, `VerificationService`, `VerificationProcessor`, exports `VerificationService`. `verification.service.ts` manages run lifecycle: `findLatest()`, `createRun()`, `saveResults()`, `verify()` (browser agent with queue support), and `getVerifiedVerdicts()` (shared lookup for "find latest non-failed → check complete → extract verdicts"). `verification.schema.ts` defines the `verifications` table. `verification.converters.ts` has `allClaimsVerified()` and `toVerificationResult()`. `verification.processor.ts` is the BullMQ worker for stage 3 jobs — also broadcasts monitor status changes via Valkey Pub/Sub and sends Discord notifications for monitor-triggered verifications.
- `verification-pipeline/` — Pipeline orchestrator + HTTP controller + report image. `verification-pipeline.module.ts` imports `TokenModule`, `ClaimModule`, `VerificationModule`, `QueueModule`, `ThrottlerModule`. `verification-pipeline.service.ts` is the cache-aware orchestrator that checks DB at each stage, only runs what's missing, and enriches results with best historical verdicts. `verification.controller.ts` handles `POST /api/v1/verifications/:address` (SSE), `GET .../status`, `GET .../report-image`. `report-image.service.ts` generates server-side PNG report cards via `@resvg/resvg-js`.
- `queue/` — BullMQ queue operations + controller + time estimator. `queue.module.ts` registers `BullModule.forRoot()` + `BullModule.registerQueue()`, imports `TokenModule`, provides `QueueService`, `QueueTimeEstimatorService`, `QueueController`, exports `BullModule` + `QueueService`. `queue.service.ts` handles enqueue (with deduplication), queue status, job status. `queue.controller.ts` handles `GET /api/v1/queue` and `GET .../jobs/:jobId`. `queue.types.ts` defines job data, progress, and response interfaces.
- `llm/` — Provider-agnostic LLM service layer. `types.ts` defines the abstract `LlmService` class (doubles as a NestJS DI token), `TokenUsage`, `LlmStructuredCallOptions`, and `LlmStructuredResult` interfaces. `llm.module.ts` maps `LlmService` → `AnthropicLlmService` (swap `useClass` to switch providers). `anthropic/anthropic-llm.service.ts` implements structured output via `messages.parse()` + `zodOutputFormat()`, with SDK-level retry and timeout. `anthropic/pricing.ts` has a model pricing registry (`MODEL_PRICING`) and `computeCost()` for USD cost computation from raw API usage (handles cache write/read tokens). Barrel export via `index.ts`.
- `twitter-agent/` — NestJS module for the claim extraction pipeline. Imports `LlmModule` for the LLM dependency. `twitter-agent.service.ts` orchestrates: extract handle → `SocialDataService.fetchProfile()` → `SocialDataService.fetchAllTweets()` → `LlmService.callStructured()` with `ClaimExtractionResponseSchema`. `social-data.service.ts` wraps the SocialData.tools API using axios + axios-retry. `claim-extraction.prompt.ts` exports the system prompt and `buildUserMessage()`. `utils.ts` has pure helpers: `extractHandle()` and `deduplicateTweets()`. `types.ts` defines SocialData response types and the `ClaimExtractionResponseSchema` Zod schema.
- `sprinter/` — Fast website scanner (Qualty Sprinter). Crawls a token's website with Playwright to check for CA presence and Twitter/X link consistency. Results are cached in PostgreSQL (`sprint.schema.ts` with UUID PK). `sprinter.module.ts` imports `TokenModule` + `ValkeyModule`, provides `CrawlService`, `SprinterService`, `SprintRepository`. `sprinter.service.ts` orchestrates: resolve token → check cache → check Valkey in-flight lock → crawl → persist. `crawl.service.ts` manages the Playwright browser lifecycle and parallel tab crawling. `sprint.schema.ts` defines the `sprints` table (UUID PK doubles as log correlation ID). `sprint.converters.ts` has `toSprintResult()`. `sprint.repository.ts` wraps `findLatestByAddress()` and `save()`. Pure crawl helpers live in `sprinter/utils/` (`crawl-helpers.ts`, `normalize.ts`). `sprinter.controller.ts` handles `POST /api/v1/sprint/:address?force=true` (SSE).
- `public-api/` — Versioned read-only public API for token data. `public-api.module.ts` imports `TokenModule`, `ClaimModule`, `VerificationModule`, `SprinterModule`, registers both versioned controllers. `public-api.service.ts` returns version-agnostic `TokenScanData` (domain objects) via `getTokenData()`. `public-api.types.ts` defines internal domain types (`TokenScanData`, `FullScanData`, `QuickScanData`). Versioned controllers and Swagger-decorated DTOs live in `v1/` and `v2/` subfolders — DTOs use `@ApiSchema` for Swagger naming, constructors, and `static fromDomain()` factory methods. V1 (`GET /api/v1/public/tokens/:address`) preserves backward compat with string-based `caStatus`/`socialsStatus`. V2 (`GET /api/v2/public/tokens/:address`) uses boolean `caMatch`/`socialsMatch`.

- `monitor/` — Monitor process only. Connects to PumpPortal WebSocket, fetches IPFS metadata, filters for utility tokens, tracks market cap via trade events, triggers the API backend's verification pipeline via HTTP.
  - **`MonitorModule`** — `monitor.module.ts` imports `ValkeyModule`, `TokenModule`, `MonitorInfrastructureModule`. `monitor.service.ts` orchestrates: PumpPortal events -> IPFS metadata fetch -> filter -> dedup (Valkey `setNx`) -> persist -> Pub/Sub broadcast -> trade watching. `pump-portal.service.ts` (PumpPortal WebSocket, RxJS `token$`/`trade$`), `monitor-filter.service.ts` (token filter — twitter + custom website), `monitor-http-client.service.ts` (axios + axios-retry HTTP client for the internal pipeline endpoint). `monitor-health.controller.ts` (monitor process only) — liveness + readiness (PumpPortal, DB, Valkey). Protected by `InternalGuard`.
  - **Runtimes (`runtimes/`):** Created by `MonitorService.onModuleInit()`, destroyed on shutdown. `trade-watcher.runtime.ts` (in-memory watchlist, trade subscription, stale eviction, mcap threshold trigger), `sol-price.runtime.ts` (Binance SOL/USD polling), `snapshot.runtime.ts` (midnight UTC stats snapshot to PostgreSQL).
- `monitor-api/` — API backend only. Lightweight monitor module with no PumpPortal connection, no runtimes.
  - **`MonitorApiModule`** — `monitor-api.module.ts` imports `ValkeyModule`, `MonitorInfrastructureModule`, `VerificationPipelineModule`. `monitor-api.service.ts` handles retry logic (re-runs pipeline in-process). `monitor-pubsub.service.ts` (Valkey Pub/Sub subscriber + `publish`). `monitor.controller.ts` serves `GET /api/v1/monitor/tokens` (paginated with class-validator query DTO), `GET /api/v1/monitor/stats`, `POST /api/v1/monitor/tokens/:address/retry`. `monitor.gateway.ts` serves WebSocket clients at `/api/v1/ws/monitor` — subscribes to Valkey Pub/Sub and forwards to local clients. `monitor.dto.ts` (query + response DTOs).
  - **Status lifecycle:** `monitoring` → `in_queue` → `verifying` → `verification_complete` / `no_claims` / `failed` / `trigger_failed`. Transitions validated by `MonitorPersistenceService.updateStatus()` against a `VALID_TRANSITIONS` map.
- `monitor-infrastructure/` — Shared infrastructure module for the monitor subsystem. `MonitorInfrastructureModule` provides `MonitorPersistenceService` (facade over `MonitoredTokenRepository` + `MonitorDailyStatsRepository`), `MonitorStatsService` (Valkey stats counters), and `McapCacheService` (Valkey mcap hash + `withMcap`). Imported by both `MonitorModule` and `VerificationModule` to avoid circular deps. `monitored-token.schema.ts` defines the `monitored_tokens` table with `monitoredTokensStatusEnum`. `monitor-daily-stats.schema.ts` defines the `monitor_daily_stats` table. Transition validation logic lives in the service layer.
- `discord/` — Discord webhook notifications. `DiscordWebhookService` sends rich embeds to a configured webhook URL after monitor-triggered verifications complete. `embed-builder.ts` constructs Discord embed payloads from verification results. Imported by `VerificationModule`.

## Non-Module Services

- `services/browser-agent/` — Browser agent package (Playwright + Claude verification). Multi-agent: Orchestrator → Preflight → Investigator → Judge. Entry: `browser-agent.service.ts`. Includes claim classification, cost governance, and wallet integration. Logger (`logger.ts`) provides `VLog` interface with `log()`, `section()`, `logStructured()` methods — `VerifyLogger` for run-level logging, `ClaimLogger` for per-claim `[CN]`-prefixed logging. When running inside a queue job, `VerifyLogger` receives a `jobId` and prefixes all lines with `[job:<id>]` for log correlation across concurrent jobs.
- `services/browser/browser.runtime.ts` — Playwright browser singleton runtime.
- `services/browser/browser-lifecycle.service.ts` — Application shutdown cleanup for Chromium + wallet recovery.
- `services/langfuse-lifecycle.service.ts` — Langfuse observability initialization and graceful shutdown.

## Infrastructure

- `infrastructure/controllers/` — `health.controller.ts` (API backend health check), `metrics.controller.ts` (Prometheus metrics). Registered directly in `AppModule` and `MonitorAppModule` respectively.
- `infrastructure/guards/` — `internal.guard.ts` (`InternalGuard`) — checks `X-Internal-Key` header against `CONFIG.monitor.internalSecret`. Used on internal-only endpoints (readiness checks, internal pipeline trigger). Fail-closed: rejects if secret is empty or mismatched.
- `infrastructure/dynamodb/` — DynamoDB client lifecycle, generic table abstraction, `DynamoDBModule` with `forRoot()` / `forFeature()`.
- `infrastructure/valkey/` — `ValkeyModule` provides `ValkeyService` for app-level cache operations. Separate from BullMQ's internal connections.
- `infrastructure/persistence/` — `@Global()` Drizzle provider. `drizzle.provider.ts` (`DRIZZLE_DB` token + factory), `drizzle.inject.ts` (`@InjectDrizzle()` decorator), `schema.ts` (barrel re-export of all tables + relations), `persistence.module.ts`. `migrations/` has historical TypeORM migrations (already applied).
- `infrastructure/metrics/` — prom-client `Registry` singleton with `backend_` prefix. `MetricsRecorder` singleton with domain metrics.
- `infrastructure/http/` — HTTP metrics facades, global request duration interceptor, global exception filter, DTO validation pipe.

## Shared Code

- `common/` — Shared DTOs used across multiple controllers. `address-param.dto.ts` validates the `:address` route param (trim + non-empty).
- `types/` — Shared backend types: `token.ts`, `twitter.ts`, `verification.ts`, `verification-pipeline.ts`, `claim.ts`, `cost.ts`, `common.ts`, `dexscreener.ts`, `pumpfun.ts`, `monitor.ts`, `monitor-status.ts`. `claim.ts` defines `ClaimPlatform` enum, `ClaimLane` type, `CLAIM_LANES` const, `ExtractedClaimSchema` (Zod), `ExtractedClaim` (inferred type), and `normalizeLanes()`. `monitor.ts` defines `IpfsTokenMetadataSchema` (Zod), `MonitorFeedToken`, `PumpPortalEvent`, `MonitorStats`, and WebSocket message types. `monitor-status.ts` defines `MonitoredTokenStatus` enum.
- `utils/domain.ts` — Domain classification helper (`runDomainCheck`).
- `utils/ipfs.ts` — IPFS URL parsing and gateway rewriting.
- `utils/parsing.ts` — Typed parsing helpers.
- `utils/sse.ts` — SSE stream helper + `withSse()` wrapper.
- `utils/twitter.ts` — Shared twitter handle display helper.
- `utils/load-env.ts` — Dotenv loading (imported as side-effect by `config.ts`).
- `utils/url.ts` — URL protocol helpers (`hasProtocol`, `ensureProtocol`).
- `utils/langfuse.ts` — Langfuse client singleton.

## NestJS Module Pattern

- Every domain concept is a NestJS feature module in its own top-level folder. `PersistenceModule` is `@Global()` — repositories inject `DRIZZLE_DB` directly, no per-module entity registration needed. Domain controllers live in their module folder, not in a shared `controllers/` folder.
- `AppModule` is a slim root that only imports feature modules + `ThrottlerModule`. No loose providers beyond lifecycle services and infrastructure controllers.
- The `LlmService` abstract class doubles as a NestJS DI token — consumers inject `LlmService`, the module maps it to the concrete provider. Swapping providers is a one-line `useClass` change in `LlmModule`.
- Modules import other modules, not individual services.
- External API services use axios + axios-retry for automatic retry with exponential backoff.

## Service Layering

- Pipeline orchestrator (`VerificationPipelineService`) → domain services (`TokenService`, `ClaimService`, `VerificationService`) → repositories → Drizzle.
- `TokenMetadataService` is for external API fetching only (DexScreener, pump.fun). `TokenService` handles DB persistence.
- Services should not skip layers (e.g. don't call repositories directly from the pipeline service).

## Module Dependency Graph

No circular deps — all arrows point one direction. Two separate module trees for the two processes:

```
AppModule (API backend — main.ts)
├── PersistenceModule (@Global Drizzle provider)
├── DynamoDBModule.forRoot()
├── LlmModule
├── TwitterAgentModule → LlmModule
├── TokenModule
├── ClaimModule
├── QueueModule → TokenModule
├── MonitorInfrastructureModule
├── DiscordModule
├── VerificationModule → ClaimModule, MonitorInfrastructureModule, ValkeyModule, DiscordModule
├── ValkeyModule
├── SprinterModule → TokenModule, ValkeyModule
├── VerificationPipelineModule → TokenModule, ClaimModule, VerificationModule, QueueModule, ValkeyModule
├── PublicApiModule → TokenModule, ClaimModule, VerificationModule, SprinterModule
├── MonitorApiModule → ValkeyModule, MonitorInfrastructureModule, VerificationPipelineModule
└── ThrottlerModule

MonitorAppModule (monitor process — monitor-main.ts)
├── PersistenceModule (@Global Drizzle provider)
├── ValkeyModule
└── MonitorModule → ValkeyModule, TokenModule, MonitorInfrastructureModule
```

## Logging

- Always use NestJS `Logger` instead of `console.log`/`console.warn`/`console.error`. The test setup silences Logger via `Logger.overrideLogger(false)`, but raw `console.*` calls leak into test output.
- Injectable services use an instance logger: `private readonly logger = new Logger(MyService.name)`.
- Standalone modules (non-class files like `browser.runtime.ts`, `langfuse.ts`, `sse.ts`) use a module-scope logger: `const logger = new Logger('ModuleName')`.
- The only exception is `main.ts`, which runs before the NestJS context exists and uses `console.log` directly.
