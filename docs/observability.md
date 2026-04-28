# Observability (Prometheus + Grafana)

This setup gives you two layers of visibility:

1. **Product-level verification metrics** from Qualty (`verify_*` + `qualty_http_*`).
2. **Service health metrics** from PostgreSQL (via `postgres-exporter`).

The goal is simple: you should be able to answer **"Is the system healthy?"**, **"What is slowing down?"**, and **"Are outcomes degrading?"** from the Grafana UI.

## What is already wired

- Prometheus config: `observability/prometheus/prometheus.yml`
- Grafana datasource provisioning: `observability/grafana/provisioning/datasources/prometheus.yml`
- Docker stack extension: `docker-compose.observability.yml`

Dashboards and alert rules are on the `observability/dashboards-alerts` branch — merge when ready.

## Quick start

1. Start backend + db in local dev:

```bash
doppler run -- docker compose up -d db
npm run server:dev
```

2. Start observability services. `DOCKER_GID` is machine-specific and lives outside Doppler; pass it inline (macOS shown; Linux uses `stat -c '%g'`):

```bash
DOCKER_GID=$(stat -f '%g' /var/run/docker.sock) doppler run -- \
  docker compose -f docker-compose.yml -f docker-compose.observability.yml up -d prometheus grafana postgres-exporter
```

3. Open:

- Prometheus: http://localhost:9090
- Grafana: http://localhost:9091

4. Login to Grafana with `GRAFANA_ADMIN_USER` / `GRAFANA_ADMIN_PASSWORD` from Doppler `dev` config (default `admin`/`admin` if unset).

## Why each metric group matters

- `verify_runs_total`, `verify_claims_total`: throughput and success/failure trend.
- `verify_*_ms`: where latency is coming from (claim execution vs LLM queue/API).
- `verify_timeouts_total`: direct signal of reliability degradation.
- `verify_cost_usd_sum`: spend visibility under load.
- `qualty_http_requests_total`, `qualty_http_request_duration_ms_*`: API demand and response performance.
- `qualty_http_requests_in_flight`: pressure on backend concurrency.
- `qualty_process_*`, `qualty_event_loop_lag_*`: Node runtime health under load.
- `pg_*`: database availability, connection pressure, storage growth.

## Monitor metrics

The monitor pipeline has its own metrics for feed processing and trade watching capacity.

**Metrics reference:**

- `monitor_events_dropped_total`: events dropped because the processing queue was full (IPFS fetch + filter pipeline can't keep up with pump.fun launch rate).
- `monitor_queue_depth`: current number of events waiting in the processing queue.
- `monitor_watchlist_size`: current number of tokens in the trade watcher watchlist (capped at `MONITOR_WATCHLIST_MAX_SIZE`, default 50).
- `monitor_watchlist_overflow_evictions_total`: tokens evicted from a full watchlist to make room for newer tokens. Non-zero means live tokens are being dropped before they can be evaluated.

**Grafana queries — when to act:**

| What to check | PromQL | When to act |
|---|---|---|
| Watchlist near capacity | `monitor_watchlist_size` | Consistently > 40 (80% of 50) → increase `MONITOR_WATCHLIST_MAX_SIZE` |
| Tokens evicted alive | `rate(monitor_watchlist_overflow_evictions_total[5m]) > 0` | Any sustained rate → increase watchlist size or reduce `MONITOR_WATCHLIST_STALE_TTL_MINUTES` |
| Event processing backed up | `monitor_queue_depth > 0` | Sustained depth → increase `MONITOR_MAX_IN_FLIGHT` (default 20) |
| Events being dropped | `rate(monitor_events_dropped_total[5m]) > 0` | Any sustained rate → increase `MONITOR_MAX_QUEUE_SIZE` (default 200) or `MONITOR_MAX_IN_FLIGHT` |

**Alert suggestions (for future):**

- Alert on `monitor_watchlist_overflow_evictions_total` increase — live tokens being dropped before evaluation.
- Alert on `monitor_events_dropped_total` increase — pump.fun events being lost entirely.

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
