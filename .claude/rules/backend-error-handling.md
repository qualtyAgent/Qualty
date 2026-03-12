---
globs: "backend/**"
---

# Error Handling and Caching

## Error Handling in External API Services

- If a method's return type already encodes failure (e.g. `Promise<T | null>`), catch errors *inside* the method and return `null`. This keeps the caller's fallback logic clean and prevents unhandled exceptions from skipping downstream steps.
- Reserve the global exception filter (`global-exception.filter.ts`) and `withSse()` error handling for truly unexpected bugs, not expected failures like "external API is down."
- Example: `TokenMetadataService.fetchFromDexScreener()` catches network errors internally and returns `null`, so the caller can fall through to pump.fun without a try/catch.

## Caching and Persistence

The existing scan pipeline caches aggressively — token metadata, extracted claims, and verification results are all persisted to PostgreSQL with no TTL. Users can force a re-scan to bypass the cache. This pattern works well for the pipeline but isn't necessarily the right approach for every new feature — ask before assuming new work should follow the same caching strategy.
