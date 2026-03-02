# Data Retention

How long each observability service keeps data, and how to change it.

## Prometheus (metrics)

**Current setting:** 15 days (`--storage.tsdb.retention.time=15d` in `docker-compose.observability.yml`).

To change, edit the Prometheus `command:` block:

```yaml
command:
  - '--config.file=/etc/prometheus/prometheus.yml'
  - '--storage.tsdb.retention.time=30d'   # ← change here
```

Then restart: `docker compose -f docker-compose.prod.yml up -d prometheus`

You can also cap by disk size instead of time:

```yaml
  - '--storage.tsdb.retention.size=500MB'
```

## Grafana

No data retention needed — Grafana is a visualization layer that reads from Prometheus. It stores no metric data itself. Dashboard configs and user settings live in the `grafana_data` volume.

## Langfuse (LLM traces)

**Current setting:** 21 days (set via direct DB update — see below).

The Data Retention UI and Projects API both require an Enterprise Edition entitlement, so on self-hosted OSS we set `retention_days` directly in the Langfuse Postgres database.

### How to change retention

Connect to the Langfuse Postgres container and update both projects:

```bash
ssh my-vps "docker exec qualty-langfuse-postgres psql -U langfuse -c \
  \"UPDATE projects SET retention_days = 21; SELECT id, name, retention_days FROM projects;\""
```

Set to `NULL` to disable retention (keep traces forever). Must be 0 or >= 3 days.

The Langfuse worker runs a `Data Retention Job` daily at ~03:15 UTC. It reads `retention_days` from the projects table and deletes traces older than that threshold from ClickHouse.

### Verifying retention is working

Check the oldest trace timestamp and total count (run on VPS):

```bash
docker exec qualty-langfuse-clickhouse clickhouse-client --password langfuse -q "SELECT project_id, min(timestamp) as oldest, count() as total FROM traces GROUP BY project_id FORMAT Pretty"
```

If `oldest` keeps moving forward (never older than the retention window) and `total` stabilizes or drops, cleanup is working. You can also check the worker logs for job execution:

```bash
ssh my-vps "docker logs qualty-langfuse-worker 2>&1 | grep -i retention | tail -10"
```

### Disk usage

Langfuse stores traces in ClickHouse (`langfuse_clickhouse_data` volume). Check current size:

```bash
ssh my-vps "docker system df -v 2>/dev/null | grep langfuse_clickhouse_data"
```

### Why not the UI or API?

- **Data Retention UI** — only available on Langfuse Enterprise Edition, not self-hosted OSS.
- **Projects API** (`POST /api/public/projects` with `retention` field) — requires organization-scoped API keys, which are also Enterprise-only.
- **Headless init** (`LANGFUSE_INIT_PROJECT_RETENTION`) — only applies during initial project creation, not to existing projects. Only supports one project.
