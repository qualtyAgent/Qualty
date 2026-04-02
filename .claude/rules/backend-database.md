---
globs: "backend/**"
---

# Database Conventions

Drizzle ORM with PostgreSQL. `casing: 'snake_case'` in the Drizzle config converts camelCase properties to snake_case columns.

## Schema and Repositories

Schema files (`*.schema.ts`) and repositories live in their feature modules (not in `infrastructure/persistence/`):
- `token/token.schema.ts` — `tokens` table with `tokensExtractionStatusEnum`. `token.converters.ts` has `toToken()` and `toTwitterProfile()` conversion functions.
- `claim/claim.schema.ts` — `claims` table with `claimsPlatformEnum`. `claim.converters.ts` has `toExtractedClaim()`. Lane normalization (`normalizeLanes()`) is called in the repository before insert (no lifecycle hooks).
- `claim/claim-verdict.schema.ts` — `claim_verdicts` table with `claimVerdictsStatusEnum` and `claimVerdictsReasonCodeEnum`. `claim.converters.ts` has `toClaimVerdict()`.
- `verification/verification.schema.ts` — `verifications` table with partial index. `verification.converters.ts` has `allClaimsVerified()` and `toVerificationResult()`.
- `sprinter/sprint.schema.ts` — `sprints` table (UUID PK). `sprint.converters.ts` has `toSprintResult()`.
- `monitor/monitored-token.schema.ts` — `monitored_tokens` table with `monitoredTokensStatusEnum`. `monitored-token.converters.ts` has `toFeedToken()`.
- `monitor/monitor-daily-stats.schema.ts` — `monitor_daily_stats` table.

Connection config in `infrastructure/persistence/`:
- `drizzle.provider.ts` — `DRIZZLE_DB` injection token, `DrizzleDB` type alias, factory provider creating a `pg.Pool` + `drizzle()` call.
- `drizzle.inject.ts` — `@InjectDrizzle()` shorthand decorator.
- `schema.ts` — Barrel re-export of all tables, enums, and relations. Passed to `drizzle()`.
- `persistence.module.ts` — `@Global()` module providing `DRIZZLE_DB` to the entire app.
- `migrations/` — Historical TypeORM migrations (already applied, never run again). Future migrations use Drizzle.

## Migration Rules

- **Auto-generate migrations** with `npm run drizzle:generate`, then hand-edit only if the generated SQL needs adjustment. Run with `npm run drizzle:migrate`. Produces `.sql` files in `backend/drizzle/`.
- **Enum exception:** Drizzle's generator (like TypeORM's) can produce destructive drop+recreate SQL for enum changes. After generating, replace the enum SQL with `ALTER TYPE ... ADD VALUE IF NOT EXISTS` — it's non-destructive and idempotent.

## Enums

- When a column has a fixed set of known values, use `pgEnum()` from `drizzle-orm/pg-core`. Define the enum values in the schema file and reference the TypeScript enum from `types/`. This gives type safety end-to-end: DB rejects invalid values, and TypeScript catches misuse at compile time.
- Existing examples: `tokensExtractionStatusEnum` in `token.schema.ts`, `claimsPlatformEnum` in `claim.schema.ts`, `claimVerdictsStatusEnum` and `claimVerdictsReasonCodeEnum` in `claim-verdict.schema.ts`, `monitoredTokensStatusEnum` in `monitored-token.schema.ts`.
- When adding values to an existing enum, remember the migration enum exception.

## Column Conventions

- Before making a new column nullable, consider whether a sensible default value exists (e.g. `false`, `0`, `['ui']`). Use `.notNull().default(value)` in the schema and a `DEFAULT` in the migration so existing rows get backfilled. Only omit `.notNull()` when the field genuinely has no meaningful default.
- For JSONB columns with specific TypeScript types, use `.$type<T>()` (e.g. `jsonb().$type<CostBreakdown | null>()`).
- Converter functions in `*.converters.ts` map nullable DB columns to clean optional interfaces. Use `?? undefined` for nullable → optional, `?? []` for nullable arrays. Row types are derived via `typeof table.$inferSelect`.
- `PersistenceModule` is `@Global()` — repositories inject `DRIZZLE_DB` directly, no per-module registration needed.

## Repository Method Naming

- **`create*()`** — pure insert, no conflict handling. Use when the PK is auto-generated (`serial`, `uuid().defaultRandom()`) so duplicates are impossible, or when `onConflictDoNothing` is the intended behavior.
- **`save*()`** — upsert (`insert().onConflictDoUpdate()`). Use when re-inserting with the same PK should update the existing row (e.g. `saveToken()` upserts on token address).
- **`upsert()`** — explicit name for upsert when the intent is obvious (e.g. `MonitorDailyStatsRepository.upsert()`).
