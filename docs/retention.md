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

**Current setting:** unlimited (traces kept forever).

Langfuse has no global retention env var. There are two ways to set it:

### Option A: Set per-project in the UI (recommended)

1. Open Langfuse (`npm run tunnel:langfuse` → http://localhost:3002)
2. Go to your project → **Settings** → **Data Retention**
3. Set the number of days (e.g. 21)

This is the simplest approach and can be changed at any time.

### Option B: Headless initialization with retention

If you want retention set automatically on project creation, use the `LANGFUSE_INIT_*` env vars in `docker-compose.langfuse.yml`:

```yaml
environment:
  LANGFUSE_INIT_ORG_ID: 'qualty'
  LANGFUSE_INIT_ORG_NAME: 'Qualty'
  LANGFUSE_INIT_PROJECT_ID: 'qualty-prod'
  LANGFUSE_INIT_PROJECT_NAME: 'Production'
  LANGFUSE_INIT_PROJECT_RETENTION: '21'        # days
  LANGFUSE_INIT_USER_EMAIL: 'your@email.com'
  LANGFUSE_INIT_USER_PASSWORD: 'your-password'
  LANGFUSE_INIT_USER_NAME: 'Admin'
```

This creates the org, project, and user on first boot with retention pre-configured. API keys are still created via the UI.

**Note:** `LANGFUSE_INIT_PROJECT_RETENTION` only applies during project creation. It does not override existing projects.

### Disk usage

Langfuse stores traces in ClickHouse, which is the heaviest service (~460 MB RAM). If disk grows too large, set retention via Option A and ClickHouse will clean up expired data automatically.
