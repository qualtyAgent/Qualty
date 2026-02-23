# Observability (Prometheus + Grafana)

This setup gives you two layers of visibility:

1. **Product-level verification metrics** from Qualty (`verify_*` + `qualty_http_*`).
2. **Service health metrics** from PostgreSQL (via `postgres-exporter`).

The goal is simple: you should be able to answer **"Is the system healthy?"**, **"What is slowing down?"**, and **"Are outcomes degrading?"** in one dashboard.

## What is already wired

- Prometheus config: `observability/prometheus/prometheus.yml`
- Alert rules: `observability/prometheus/alerts.yml`
- Grafana datasource provisioning: `observability/grafana/provisioning/datasources/prometheus.yml`
- Grafana dashboard provisioning: `observability/grafana/provisioning/dashboards/dashboards.yml`
- Prebuilt dashboard: `observability/grafana/dashboards/qualty-overview.json`
- Docker stack extension: `docker-compose.observability.yml`

## Quick start

1. Start backend + db in local dev:

```bash
docker compose up -d db
npm run server:dev
```

2. Start observability services:

```bash
docker compose -f docker-compose.yml -f docker-compose.observability.yml up -d prometheus grafana postgres-exporter
```

3. Open:

- Prometheus: http://localhost:9090
- Grafana: http://localhost:3001

4. Login to Grafana:

- Username: `admin` (or `GRAFANA_ADMIN_USER`)
- Password: `admin` (or `GRAFANA_ADMIN_PASSWORD`)

5. Open dashboards:

- `Qualty Overview` for rolling windows (rate/increase over recent time windows).
- `Qualty Lifetime` for cumulative totals and lifetime averages.

## Why each metric group matters

- `verify_runs_total`, `verify_claims_total`: throughput and success/failure trend.
- `verify_*_ms`: where latency is coming from (claim execution vs LLM queue/API).
- `verify_timeouts_total`: direct signal of reliability degradation.
- `verify_cost_usd_sum`: spend visibility under load.
- `qualty_http_requests_total`, `qualty_http_request_duration_ms_*`: API demand and response performance.
- `qualty_http_requests_in_flight`: pressure on backend concurrency.
- `qualty_process_*`, `qualty_event_loop_lag_*`: Node runtime health under load.
- `pg_*`: database availability, connection pressure, storage growth.

## Alerting included

Prometheus rules are preconfigured for:

- backend scrape down
- HTTP 5xx ratio too high
- LLM queue wait too high
- claim timeout spikes
- failed run spikes
- postgres/exporter down

## If backend runs in Docker instead of host

`prometheus.yml` currently scrapes `host.docker.internal:3000` (host-run backend).

If you run backend as the `backend` container, change target to:

```yaml
targets: ['backend:3000']
```

Then restart Prometheus:

```bash
docker compose -f docker-compose.yml -f docker-compose.observability.yml restart prometheus
```

## Stop services

```bash
docker compose -f docker-compose.yml -f docker-compose.observability.yml down
```
