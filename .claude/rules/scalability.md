---
globs: "backend/**"
---

# Scalability

The backend runs as multiple container replicas behind a load balancer (Traefik). Any request can hit any replica. New features must work correctly in this environment.

## Key Constraints

- **No in-memory state that needs to be shared.** If multiple replicas need to see the same state (locks, caches, deduplication flags), use Valkey (shared Redis). If it's persisted data, use PostgreSQL. In-memory state is only acceptable for replica-local concerns (e.g. a local singleton like the Playwright browser connection, Prometheus metrics registry).
- **The browser service is shared** — all backend replicas connect to the same remote Playwright browser via `BROWSER_WS_ENDPOINT`. Don't assume each replica has its own browser.
- **BullMQ jobs can be picked up by any replica** — job processing logic must not depend on which replica enqueues vs. which processes the job.

## When Adding New Features

Before proposing an implementation, consider: "does this break if two replicas are running?" Specifically:
- Would an in-memory cache cause stale/inconsistent reads across replicas? → Use Valkey.
- Would a lock or deduplication check fail if it's only in-memory? → Use Valkey with a TTL key (see `pipeline:running:{address}` in the verification pipeline and `sprint:running:{address}` in the sprinter).
- Would a scheduled task (cron, interval) run on every replica when it should run once? → Coordinate via Valkey or BullMQ. The monitor runs as a separate single-instance process (`monitor-main.ts`). No leader election needed — Docker restarts on crash. Mutable state (trade watchlist, SOL price cache, snapshot timer) lives in per-process runtime objects created by `MonitorService.onModuleInit()`.
- Is there any file written to disk that another replica needs to read? → Use a shared store (DB, S3) instead.
