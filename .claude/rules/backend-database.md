---
globs: "backend/**"
---

# Database Conventions

TypeORM with PostgreSQL. SnakeNamingStrategy converts camelCase properties to snake_case columns.

## Entities and Repositories

Entities and repositories live in their feature modules (not in `infrastructure/persistence/`):
- `token/token.entity.ts` — `tokens` table: address (PK), symbol, name, image, marketCap, liquidity, dexUrl, telegram, websites (jsonb), website, twitterUrl, twitterHandle, twitterBio, twitterFollowers. One-to-many with verifications. Has `toToken()` and `toTwitterProfile()` conversion methods.
- `verification/verification.entity.ts` — `verifications` table: id (PK auto), tweetsUsed (jsonb), cost (jsonb), verificationMetadata (jsonb). Many-to-one FK to tokens, one-to-many with claims. Has `allClaimsVerified` getter and `toVerificationResult()` conversion method.
- `claim/claim.entity.ts` — `claims` table: id (PK auto), position, claim, passCondition, platform (enum `ClaimPlatform`), lanes (jsonb, nullable `ClaimLane[]`). Many-to-one FK to tokens, one-to-many with claim verdicts. Has `@BeforeInsert`/`@BeforeUpdate` lifecycle hooks that call `normalizeLanes()`. Has `toExtractedClaim()` conversion method.
- `claim/claim-verdict.entity.ts` — tracks per-run verdicts for each claim.
- `sprinter/sprint.entity.ts` — `sprints` table: id (UUID PK, doubles as log correlation ID), checks (jsonb), pagesVisited (jsonb), siteUnreachable, durationMs, error, domainCheckResult (jsonb). Many-to-one FK to tokens (CASCADE delete). Has `toSprintResult()` conversion method.

Connection config remains in `infrastructure/persistence/`:
- `typeorm.config.ts` — DB connection config. Entity imports point to feature module paths.
- `data-source.ts` — DataSource for CLI-based migrations.
- `persistence.module.ts` — Registers `TypeORM.forRoot()` only.
- `migrations/` — TypeORM auto-generated + hand-written migrations.

## Migration Rules

- **Always auto-generate migrations** with `npm run migration:generate`, then hand-edit on top only if the generated SQL needs adjustment. Never hand-write migrations from scratch. Run with `npm run migration:run`.
- **Enum exception:** TypeORM's auto-generator produces destructive drop+recreate SQL for enum changes. After auto-generating, replace the enum SQL with `ALTER TYPE ... ADD VALUE IF NOT EXISTS` — it's non-destructive and idempotent. See `1772500000000-add-broken-status.ts` for the pattern.
- Migration timestamps must reflect actual execution order. A migration that adds an enum value must have a timestamp *after* the migration that creates that enum.

## Enums

- When a column has a fixed set of known values (statuses, categories, types), always use a PostgreSQL enum — not a bare `string`. Define a TypeScript `enum` in the shared `types/` folder, use `@Column({ type: 'enum', enum: MyEnum })` in the entity, and type the property as `MyEnum` (not `string`). This gives you type safety end-to-end: DB rejects invalid values, and TypeScript catches misuse at compile time.
- Existing examples: `ClaimPlatform` enum on `claim.entity.ts`, verdict status enums on `claim-verdict.entity.ts`.
- When adding values to an existing enum, remember the migration enum exception: replace destructive SQL with `ALTER TYPE ... ADD VALUE IF NOT EXISTS`.

## Column Conventions

- Before making a new column nullable, consider whether a sensible default value exists (e.g. `false`, `0`, `[]`, a default enum value). Use `@Column({ default: value })` + a `DEFAULT` in the migration so existing rows get backfilled. Only use `nullable: true` when the field genuinely has no meaningful default and "absent" is a distinct state from any real value.
- When a column is nullable, use `nullable: true` in the `@Column` decorator and `?: T | null` in TypeScript.
- Entities have conversion methods (`toToken()`, `toTwitterProfile()`, `toClaimVerdict()`, `toVerificationResult()`) to map nullable DB columns to clean optional interfaces. Use `?? undefined` for nullable → optional, `?? []` for nullable arrays.
- Each feature module registers its entities via `TypeORM.forFeature([Entity])`. `PersistenceModule` only handles `TypeORM.forRoot()`.
