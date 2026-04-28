# Deployment

## Local Development

```bash
# Start infrastructure (Postgres + Valkey + browser)
doppler run -- docker compose up -d

# SSH tunnel to VPS Langfuse (required before starting backend)
npm run tunnel:langfuse           # Langfuse only
npm run tunnel                    # All (Grafana + Langfuse + Prometheus)

# Start backend + frontend
npm run dev                       # Both (NestJS on 3000, Vite on 5173)
npm run server:dev                # Backend only
npm run client:dev                # Frontend only

# Stop / reset
docker compose down               # Stop containers
docker compose down -v            # Stop + delete database volume (full DB reset)
```

The npm scripts (`server:dev`, `monitor:dev`, `server:start`) pull secrets from Doppler `dev` automatically — no need to prefix anything. `docker compose up -d` does need `doppler run --` so Compose can interpolate `${VAR}` from the shell.

## How It Works

The deployment pipeline is fully automated using Docker and Watchtower:

1. **You run `npm run deploy` locally** — this builds the backend and frontend Docker images for linux/amd64 + linux/arm64 and pushes them to GitHub Container Registry (GHCR).
2. **Watchtower (running on the VPS) polls GHCR every 30 seconds** — when it detects new images, it pulls them, stops the old containers, and starts new ones with the same config.
3. **Zero manual SSH required** — just push and watch.

```
Local machine                         VPS
─────────────────                     ───────────────────────
npm run deploy                        Watchtower polls GHCR
  → builds + pushes backend image       → detects new image(s)
  → builds + pushes frontend image      → pulls new image(s)
  → images pushed to GHCR               → restarts updated containers
```

## Prerequisites

### Local Machine

- Docker with `buildx` support (comes with Docker Desktop)
- Logged into GHCR: `docker login ghcr.io -u YOUR_GITHUB_USERNAME`

### VPS

- Docker Engine installed
- Doppler CLI installed and a `prd` service token configured (see `docs/vps-setup.md`)
- `docker-compose.prod.yml` in the project directory (`/home/qualty/larpscan`); `.env` is generated from Doppler via `./scripts/sync-env.sh`
- GHCR credentials in `~/.docker/config.json` (Watchtower reads this to pull private images)
- All services running: `docker compose -f docker-compose.prod.yml up -d`

## Deploy Commands

```bash
# From local machine, in the project root

npm run deploy            # Build and push both backend + frontend
npm run deploy:backend    # Build and push backend only
npm run deploy:frontend   # Build and push frontend only
```

Watchtower picks up new images within 30 seconds automatically.

## Deploy Scenarios — When Do I Need to Sync Env?

| Scenario | Code deploy | Env sync on VPS |
|---|---|---|
| Code-only changes | `npm run deploy` | not needed |
| Existing secret value rotated in Doppler | not needed | yes |
| New env var added to Doppler + code | `npm run deploy` | yes |

**"Env sync on VPS"** means SSH'ing in and running:

```bash
ssh my-vps "cd ~/larpscan && ./scripts/sync-env.sh && docker compose -f docker-compose.prod.yml up -d"
```

`sync-env.sh` regenerates `.env` from Doppler `prd`. The follow-up `docker compose up -d` recreates containers with the fresh env (Watchtower won't do this — it only reacts to image changes, not env changes).

The "new env var" row is the easy-to-forget one: deploying the code without running `sync-env.sh` will leave the container missing the variable, even after Watchtower restart.

## Verifying a Deployment

### 1. Watch Watchtower Logs (on VPS)

```bash
docker logs -f watchtower
```

You should see something like (with `--rolling-restart`, replicas restart one at a time):

```
level=info msg="Found new ghcr.io/qualtyagent/larpscan/qualty-backend:prod image"
level=info msg="Stopping /qualty-backend-1 ..."
level=info msg="Creating /qualty-backend-1"
level=info msg="Stopping /qualty-backend-2 ..."
level=info msg="Creating /qualty-backend-2"
```

### 2. Check Containers (on VPS)

```bash
# Verify containers are running (2 replicas each for backend + frontend)
docker ps --filter name=qualty

# Check backend logs for startup errors (pick a replica)
docker logs qualty-backend-1 --tail 30

# Check frontend logs
docker logs qualty-frontend-1 --tail 30
```

### 3. Hit the Endpoints

```bash
# Frontend (should return 200)
curl -I https://qualty.io

# API (backend)
curl https://qualty.io/api/v1/health

# SPA fallback (non-root route should return 200, not 404)
curl -I https://qualty.io/docs
```

## VPS Setup (First Time)

### 1. Install Docker

Follow the official Docker docs for your distro (Ubuntu, Debian, etc.).

### 2. Log into GHCR

```bash
# Create a GitHub Personal Access Token (classic) with `read:packages` scope
echo "YOUR_TOKEN" | docker login ghcr.io -u YOUR_GITHUB_USERNAME --password-stdin
```

This saves credentials to `~/.docker/config.json`, which Watchtower uses to authenticate pulls.

### 3. Sync secrets from Doppler

The repo is cloned on the VPS — run `git pull` to get the latest compose files and config. Then generate `.env` from Doppler:

```bash
cd /home/qualty/larpscan
./scripts/sync-env.sh
```

See `docs/vps-setup.md` for the Doppler service token setup if you haven't done it yet.

### 4. Set Docker GID

Prometheus needs read access to the Docker socket for auto-discovery (`docker_sd_configs`). The socket's group ID is machine-specific, so it's stored in the Doppler `prd` config. To get the value for this VPS:

```bash
stat -c '%g' /var/run/docker.sock
```

Set the result as `DOCKER_GID` in the Doppler dashboard (project `qualty`, config `prd`), then re-run `./scripts/sync-env.sh`. If `DOCKER_GID` is missing, `docker compose up` will fail with a clear error message.

### 5. Start Everything

```bash
cd /home/qualty/larpscan
docker compose -f docker-compose.prod.yml up -d
```

This starts: PostgreSQL, Traefik (reverse proxy + TLS), the backend, the frontend, and Watchtower.

## Architecture on the VPS

```
docker-compose.prod.yml (includes observability + langfuse compose files):

  traefik            — Reverse proxy, handles HTTPS via Let's Encrypt
  db                 — PostgreSQL 17 (data persisted in pgdata volume)
  backend (x2)       — NestJS API at /api/v1/* (image from GHCR, port 3000 internal, 2 replicas)
  frontend (x2)      — Nginx SPA at /* (image from GHCR, port 80 internal, 2 replicas)
  watchtower         — Auto-updates backend + frontend with rolling restart
  prometheus         — Metrics collection (127.0.0.1:9090, SSH tunnel only)
  grafana            — Dashboards + log exploration (127.0.0.1:9091, SSH tunnel only)
  loki               — Log aggregation (127.0.0.1:9093, SSH tunnel only)
  alloy              — Ships Docker container logs to Loki (replaces Promtail)
  postgres-exporter  — Exports DB metrics to Prometheus
  langfuse-web       — LLM trace UI (127.0.0.1:9092, SSH tunnel only)
  langfuse-worker    — Background trace ingestion
  langfuse-postgres  — Langfuse transactional DB (separate from app DB)
  langfuse-clickhouse — OLAP DB for traces
  langfuse-redis     — Cache and job queue
  langfuse-minio     — S3-compatible object storage
```

Docker Compose files are modular using the `include` directive (v2.20+):
- `docker-compose.prod.yml` — core services + includes the other two files
- `docker-compose.observability.yml` — Prometheus + Grafana + Loki + Alloy + postgres-exporter
- `docker-compose.langfuse.yml` — Langfuse v3 stack (6 services)

All included services share the same Docker network. The `.env` file (generated from Doppler via `./scripts/sync-env.sh`) is read by all three compose files for shell interpolation and `env_file` injection.

- Everything is served from `qualty.io` (single domain)
- Traefik routes `qualty.io/api/v1/*` → backend:3000 (PathPrefix match, higher priority)
- Traefik routes `qualty.io/*` → frontend:80 (Host match, lower priority)
- HTTP automatically redirects to HTTPS
- TLS certificates are auto-provisioned via Let's Encrypt
- Backend and frontend each run 2 replicas behind Traefik's load balancer
- Watchtower uses `--rolling-restart` to restart replicas one at a time (zero-downtime deploys)
- Watchtower watches containers with the `com.centurylinklabs.watchtower.enable=true` label (backend + frontend)
- Observability ports (Grafana, Prometheus, Loki, Langfuse) are bound to `127.0.0.1` — not publicly routable

## Accessing Observability Tools

Grafana, Prometheus, and Langfuse are bound to `127.0.0.1` on the VPS (not publicly routable). Access them via SSH tunnel:

```bash
ssh -L 9090:localhost:9090 -L 9091:localhost:9091 -L 9092:localhost:9092 -L 9093:localhost:9093 user@your-vps
```

Then open locally:
- **Grafana:** http://localhost:9091 (login with `GRAFANA_ADMIN_USER` / `GRAFANA_ADMIN_PASSWORD` — values are in the Doppler `prd` config)
- **Langfuse:** http://localhost:9092 (create account on first login, then generate API keys in Settings → API Keys)
- **Prometheus:** http://localhost:9090
- **Loki API:** http://localhost:9093 (direct API access; usually queried via Grafana instead)

### Local Dev → VPS Langfuse

Both local dev and production backends push traces to the **same Langfuse instance** on the VPS. This gives you a single global trace store:

- **Production backend:** Uses `LANGFUSE_BASE_URL=http://langfuse-web:3000` (Docker internal network)
- **Local dev backend:** `LANGFUSE_BASE_URL=http://localhost:9092` is set in the Doppler `dev` config, then open the SSH tunnel above

Prometheus only scrapes the production backend (pull-based, Docker network only). Local dev metrics don't go to Prometheus — that's fine since dashboards show production data.

## Troubleshooting

### Watchtower API version error

If you see `client version 1.25 is too old`, add `DOCKER_API_VERSION=1.44` to the watchtower environment in `docker-compose.prod.yml`.

### Watchtower not pulling new images

- Check that `~/.docker/config.json` on the VPS has valid GHCR credentials
- Verify the image name in `docker-compose.prod.yml` matches what the deploy scripts push
- Check watchtower logs: `docker logs watchtower --tail 30`

### Backend won't start

```bash
# Check logs for errors (pick a replica)
docker logs qualty-backend-1 --tail 50

# Verify env vars are loaded
docker exec qualty-backend-1 env | grep DB_
```

### Database connection issues

The backend depends on the `db` service being healthy. If the DB isn't ready:

```bash
# Check DB health
docker ps --filter name=qualty-db

# Check DB logs
docker logs qualty-db --tail 20
```
