# Cached Verification Pipeline — Refactoring Plan

## Context

Currently, every scan starts from scratch — fetching metadata from DexScreener, extracting claims from Twitter, and running browser verification — even for tokens that have already been fully analyzed. This wastes external API calls (SocialData, DexScreener, Anthropic) and time. The goal is to cache all pipeline stages in PostgreSQL and only run the stages that are missing, with a "Force Re-scan" button to bypass cache when needed.

## Overview

- **New unified backend endpoint** `GET /api/v1/scan/:address?force=true|false` that checks the DB at each pipeline stage and only runs what's missing
- **Extend DB schema** to store full token metadata + verification results on claims
- **Rewrite frontend** to use TanStack Query mutations and consume the unified response
- Keep old endpoints (`/claims`, `/verifications`) during transition

---

## Step 1 — Extend database entities + migration

### `token.entity.ts` — add columns for full metadata + twitter profile caching

New columns:
- `image` (varchar 2048, **nullable**) — token image URL (Pinata-rewritten for IPFS)
- `marketCap` (real, **NOT NULL, default 0**) — USD market cap at extraction time
- `liquidity` (real, **NOT NULL, default 0**) — USD liquidity at extraction time
- `dexUrl` (varchar 2048, **nullable**) — DexScreener pair URL
- `telegram` (varchar 2048, **nullable**) — Telegram URL
- `websites` (jsonb, **nullable**) — `{ url, label }[]` array from DexScreener
- `twitterHandle` (varchar 255, **nullable**) — cached handle
- `twitterBio` (text, **nullable**) — cached bio
- `twitterFollowers` (int, **nullable**) — cached follower count
- `verificationMeta` (jsonb, **nullable**) — `{ stepsUsed, totalTimeMs, apiCost?, llmCalls?, runId }` aggregate stats from browser verification run

### `claim.entity.ts` — add verification result columns

New columns:
- `status` (varchar 64, **nullable**) — `'verified' | 'larp' | 'untestable' | 'site_not_functioning' | 'inconclusive'`, null = not yet verified
- `evidence` (text, **nullable**) — browser agent evidence text
- `reasonCode` (varchar 64, **nullable**) — machine-readable reason code
- `confidence` (real, **nullable**) — 0.0–1.0 confidence score

### Generate migration

Run `npm run migration:generate` after entity changes, then verify migration applies cleanly on app startup (auto-run).

---

## Step 2 — Update `TokenMetadataService` — parallel fetch + merge

### Run both DexScreener and pump.fun in parallel

- Use `Promise.allSettled` so one failing doesn't kill the other
- Both responses are already Zod-validated (`DexScreenerResponseSchema`, `PumpFunCoinSchema`)
- Add a Zod schema for the merged `Token` output to validate the final shape

### Merge strategy

| Field | Priority | Notes |
|---|---|---|
| `address`, `name`, `symbol` | DexScreener > pump.fun | Core identity |
| `image` | DexScreener (CDN quality) > pump.fun (IPFS→Pinata) | Rewrite IPFS URLs to `pump.mypinata.cloud` |
| `marketCap` | DexScreener > pump.fun | DexScreener is more accurate for traded tokens |
| `liquidity` | DexScreener only | pump.fun has no equivalent (0) |
| `dexUrl` | DexScreener only | pump.fun has no equivalent |
| `website`, `websites` | DexScreener > pump.fun | DexScreener has richer array |
| `twitter` | DexScreener socials > pump.fun twitter field | |
| `telegram` | DexScreener socials only | pump.fun has no telegram |

### IPFS image URL rewriting

Port logic from old `resolveIpfsAvatarUrl`: strip CID from `ipfs://` or `*/ipfs/*` URLs and rebuild as `https://pump.mypinata.cloud/ipfs/<CID>`. Skip query params (frontend concern). Non-IPFS URLs (DexScreener CDN, DigitalOcean Spaces, etc.) left as-is.

### Frontend image fallback

Show a placeholder/generic token icon when image fails to load (like `FallbackAvatar` pattern). No network-level image validation in the backend — just Zod URL shape validation.

---

## Step 3 — Update repositories + naming cleanup

### `token.repository.ts`

- Rename `SaveTokenExtractionInput` → `SaveTokenInput` (we're saving a token, not an "extraction")
- Rename `saveTokenExtraction()` → `saveToken()` (same reason)
- Update `SaveTokenInput` to accept all `Token` fields + twitter profile fields
- Update `saveToken()` to persist all new fields
- Add `findByAddress(address): Promise<TokenEntity | null>` — loads token with eager claims
- Add `saveVerificationMeta(address, meta)` — saves the verification aggregate stats

### `claims.repository.ts`

- Rename `ReplaceTokenClaimsInput` → `ReplaceClaimsInput` ("Token" redundant inside `ClaimsRepository`)
- Rename `replaceTokenClaims()` → `replaceClaims()` (same)
- Add `updateClaimVerifications(tokenAddress, verifications: ClaimVerification[])` — matches each verification to its claim row by claim text and updates status/evidence/reasonCode/confidence

---

## Step 4 — Create unified scan service + controller

### New `types/scan.ts`

```ts
CacheStatus = 'full_cache' | 'claims_cached' | 'token_cached' | 'fresh'

ScanResult {
  token?, tier1, twitter, verification, cacheStatus, error?
}
```

### New `services/scan.service.ts` — the core cache-aware pipeline

Injects: `TokenMetadataService`, `TwitterAgentService`, `VerificationsService`, `TokenRepository`, `ClaimsRepository`

`scan(address, forceRescan, sendLog)` logic:
1. If `!forceRescan`, lookup token by address (with eager claims)
2. **Full cache** — token + claims + all claims have status → reconstruct result from DB, log "Full verification found in cache"
3. **Claims cached** — token + claims but null statuses → reconstruct token/twitter from DB, run only browser verification, log "Claims found but not verified, starting verification..."
4. **Token cached** — token exists, no claims → re-run twitter extraction + browser verification, log "Token cached, extracting claims..."
5. **Fresh** — no token (or forceRescan) → full pipeline, log "Starting full scan..."

After each stage completes, persist results to DB. Delegates to existing `TokenMetadataService`, `TwitterAgentService`, and `VerificationsService` — no business logic duplication.

### New `controllers/scan.controller.ts`

`GET /api/v1/scan/:address?force=true` — validates params, calls `ScanService.scan()` via `withSse()`.

### New `validators/scan.dto.ts`

Same pattern as `ClaimsParamsDto` (renamed from `ExtractClaimsParamsDto`).

### Register in `app.module.ts`

Add `ScanController` and `ScanService`.

---

## Step 5 — Frontend: install TanStack Query

- `npm install @tanstack/react-query` in frontend/
- Wrap app with `QueryClientProvider` in `main.tsx`

---

## Step 6 — Frontend: unified scan flow

### New `api/types/scan.ts` — `ScanResult` + `CacheStatus` frontend types

### New `api/endpoints/scan.ts` — `scanToken(address, { force?, onLog? })` using `sseRequest`

### Rewrite `useScan.ts`

- `ScanPhase` simplifies to `'idle' | 'scanning' | 'done'` (backend orchestrates sub-phases)
- Use `useMutation` from TanStack Query — mutation function is `scanToken()`
- SSE log streaming continues via `onLog` callback into React state
- Returns unified `scanResult: ScanResult | null` instead of separate `checkResult` + `verification`
- New `handleForceRescan()` action that calls `mutation.mutate({ address, force: true })`

### Update `ScanForm.tsx`

- Simplified phase labels: `scanning` → "Scanning..."
- Add "Force Re-scan" secondary button (visible when `phase === 'done'` and results exist)

### Update `ScanLogPanel.tsx`

- Adapt to new simplified `ScanPhase`

### Update `ScanPage.tsx`

- Destructure `scanResult` instead of `checkResult` + `verification`
- Derive `token`, `tier1`, `twitter`, `verification` from `scanResult`
- Pass `showForceRescan` + `onForceRescan` to `ScanForm`
- Remove manual `skipReason` logic (backend communicates via SSE logs)
- Optional: small cache status badge when `cacheStatus === 'full_cache'`

### Update `api/index.ts` barrel export

---

## Step 7 — Tests

### Unit tests (`backend/tests/scan/`)

**`scanCachePipeline.test.ts`** — mock repos + services, test all 5 cache paths:
1. Full cache hit → no API calls, returns cached data
2. Claims cached, no verification → only browser verification runs
3. Token cached, no claims → twitter extraction + verification
4. Fresh scan → full pipeline
5. Force re-scan → full pipeline regardless of cache

**`claimsRepository.test.ts`** — test `updateClaimVerifications` matching logic

### Integration verification (manual)
1. Scan fresh address → full pipeline, results persisted
2. Scan same address → instant cache hit, log says "Full verification found"
3. Manually null out claim statuses in DB → scan again → only runs verification
4. Delete claims in DB → scan again → runs extraction + verification
5. Scan with `?force=true` → full pipeline

---

## Files to create
- `backend/src/types/scan.ts`
- `backend/src/services/scan.service.ts`
- `backend/src/controllers/scan.controller.ts`
- `backend/src/validators/scan.dto.ts`
- `backend/src/infrastructure/persistence/migrations/<timestamp>-migration.ts` (generated)
- `frontend/src/api/types/scan.ts`
- `frontend/src/api/endpoints/scan.ts`
- `backend/tests/scan/scanCachePipeline.test.ts`
- `backend/tests/scan/claimsRepository.test.ts`

## Naming cleanup (done alongside affected steps)

Renames applied as part of this refactoring to reduce verbosity and improve consistency. The `learnings.repository.ts` already uses clean short names (`save()`, `findAll()`) — aligning the rest to match.

| File | Current | Renamed To | Why |
|---|---|---|---|
| `token.repository.ts` | `SaveTokenExtractionInput` | `SaveTokenInput` | Not saving an "extraction", saving a token |
| `token.repository.ts` | `saveTokenExtraction()` | `saveToken()` | Same |
| `claims.repository.ts` | `ReplaceTokenClaimsInput` | `ReplaceClaimsInput` | "Token" redundant inside `ClaimsRepository` |
| `claims.repository.ts` | `replaceTokenClaims()` | `replaceClaims()` | Same |
| `claims.service.ts` | `ClaimsExtractionResult` | `ClaimsResult` | "Extraction" redundant in context |
| `claims.service.ts` | `persistClaimsExtraction()` | `persistClaims()` | Same |
| `validators/claims.dto.ts` | `ExtractClaimsParamsDto` | `ClaimsParamsDto` | "Extract" implied by endpoint |
| `validators/verification.dto.ts` | `CreateVerificationBodyDto` | `VerificationBodyDto` | "Create" implied by POST |

All call sites (controllers, services, tests) updated to match.

---

## Files to modify
- `backend/src/infrastructure/persistence/entities/token.entity.ts` — add metadata + twitter profile columns
- `backend/src/infrastructure/persistence/entities/claim.entity.ts` — add verification columns
- `backend/src/infrastructure/persistence/repositories/token.repository.ts` — save all fields + findByAddress
- `backend/src/infrastructure/persistence/repositories/claims.repository.ts` — rename + updateClaimVerifications
- `backend/src/services/token-metadata.service.ts` — parallel fetch + merge + IPFS rewrite
- `backend/src/services/claims.service.ts` — rename `ClaimsExtractionResult` → `ClaimsResult`, `persistClaimsExtraction()` → `persistClaims()`
- `backend/src/validators/claims.dto.ts` — rename `ExtractClaimsParamsDto` → `ClaimsParamsDto`
- `backend/src/validators/verification.dto.ts` — rename `CreateVerificationBodyDto` → `VerificationBodyDto`
- `backend/src/controllers/claims.controller.ts` — update references to renamed DTOs/services
- `backend/src/controllers/verifications.controller.ts` — update references to renamed DTOs
- `backend/src/app.module.ts` — register ScanController + ScanService
- `frontend/package.json` — add @tanstack/react-query
- `frontend/src/main.tsx` — QueryClientProvider
- `frontend/src/features/scan/hooks/useScan.ts` — rewrite with useMutation
- `frontend/src/features/scan/components/ScanForm.tsx` — simplified phases + force re-scan button
- `frontend/src/features/scan/components/ScanLogPanel.tsx` — simplified phases
- `frontend/src/pages/ScanPage.tsx` — unified ScanResult consumption
- `frontend/src/api/types/index.ts` — export new types
- `frontend/src/api/index.ts` — export scanToken
