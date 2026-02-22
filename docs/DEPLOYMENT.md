# Deployment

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
- `docker-compose.prod.yml` and `.env` in the project directory (`/home/qualty/larpscan`)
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

## Verifying a Deployment

### 1. Watch Watchtower Logs (on VPS)

```bash
docker logs -f watchtower
```

You should see something like:

```
level=info msg="Found new ghcr.io/qualtyagent/larpscan/qualty-backend:prod image"
level=info msg="Stopping /qualty-backend ..."
level=info msg="Creating /qualty-backend"
```

### 2. Check Containers (on VPS)

```bash
# Verify containers are running
docker ps --filter name=qualty

# Check backend logs for startup errors
docker logs qualty-backend --tail 30

# Check frontend logs
docker logs qualty-frontend --tail 30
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

### 3. Upload Config Files

Copy `docker-compose.prod.yml` and `.env` to the project directory on the VPS:

```bash
scp docker-compose.prod.yml .env your-user@your-vps:/home/qualty/larpscan/
```

### 4. Start Everything

```bash
cd /home/qualty/larpscan
docker compose -f docker-compose.prod.yml up -d
```

This starts: PostgreSQL, Traefik (reverse proxy + TLS), the backend, the frontend, and Watchtower.

## Architecture on the VPS

```
docker-compose.prod.yml defines:

  traefik        — Reverse proxy, handles HTTPS via Let's Encrypt
  db             — PostgreSQL 17 (data persisted in pgdata volume)
  backend        — NestJS API at /api/v1/* (image from GHCR, port 3000 internal)
  frontend       — Nginx SPA at /* (image from GHCR, port 80 internal)
  watchtower     — Auto-updates backend + frontend when new images are pushed
```

- Everything is served from `qualty.io` (single domain)
- Traefik routes `qualty.io/api/v1/*` → backend:3000 (PathPrefix match, higher priority)
- Traefik routes `qualty.io/*` → frontend:80 (Host match, lower priority)
- HTTP automatically redirects to HTTPS
- TLS certificates are auto-provisioned via Let's Encrypt
- Watchtower watches containers with the `com.centurylinklabs.watchtower.enable=true` label (backend + frontend)

## Troubleshooting

### Watchtower API version error

If you see `client version 1.25 is too old`, add `DOCKER_API_VERSION=1.44` to the watchtower environment in `docker-compose.prod.yml`.

### Watchtower not pulling new images

- Check that `~/.docker/config.json` on the VPS has valid GHCR credentials
- Verify the image name in `docker-compose.prod.yml` matches what the deploy scripts push
- Check watchtower logs: `docker logs watchtower --tail 30`

### Backend won't start

```bash
# Check logs for errors
docker logs qualty-backend --tail 50

# Verify env vars are loaded
docker exec qualty-backend env | grep DB_
```

### Database connection issues

The backend depends on the `db` service being healthy. If the DB isn't ready:

```bash
# Check DB health
docker ps --filter name=qualty-db

# Check DB logs
docker logs qualty-db --tail 20
```
