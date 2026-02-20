# Deployment

## How It Works

The deployment pipeline is fully automated using Docker and Watchtower:

1. **You run `npm run deploy:backend` locally** — this builds the backend Docker image for linux/amd64 + linux/arm64 and pushes it to GitHub Container Registry (GHCR).
2. **Watchtower (running on the VPS) polls GHCR every 30 seconds** — when it detects a new image, it pulls it, stops the old container, and starts a new one with the same config.
3. **Zero manual SSH required** — just push and watch.

```
Local machine                         VPS
─────────────────                     ───────────────────────
npm run deploy:backend                Watchtower polls GHCR
  → docker buildx build + push         → detects new image
  → image pushed to GHCR               → pulls new image
                                        → restarts qualty-backend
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

## Deploying a New Backend Version

```bash
# From local machine, in the project root
npm run deploy:backend
```

This runs `scripts/deploy.sh`, which does:

```bash
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  --provenance=false \
  --sbom=false \
  -t ghcr.io/qualtyagent/larpscan/qualty-backend:latest \
  -f backend/Dockerfile backend --push
```

Watchtower picks it up within 30 seconds automatically.

## Verifying a Deployment

### 1. Watch Watchtower Logs (on VPS)

```bash
docker logs -f watchtower
```

You should see something like:

```
level=info msg="Found new ghcr.io/qualtyagent/larpscan/qualty-backend:latest image"
level=info msg="Stopping /qualty-backend ..."
level=info msg="Creating /qualty-backend"
```

### 2. Check the Backend Container (on VPS)

```bash
# Verify the container is running and healthy
docker ps --filter name=qualty-backend

# Check backend logs for startup errors
docker logs qualty-backend --tail 30
```

### 3. Hit the API

```bash
curl https://api.qualty.io/api/v1/health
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

This starts: PostgreSQL, Traefik (reverse proxy + TLS), the backend, and Watchtower.

## Architecture on the VPS

```
docker-compose.prod.yml defines:

  traefik        — Reverse proxy, handles HTTPS via Let's Encrypt
  db             — PostgreSQL 17 (data persisted in pgdata volume)
  backend        — NestJS API (image from GHCR, port 3000 internal)
  watchtower     — Auto-updates backend when new image is pushed
```

- Traefik routes `api.qualty.io` → backend:3000 over HTTPS
- HTTP automatically redirects to HTTPS
- TLS certificates are auto-provisioned via Let's Encrypt
- Watchtower only watches containers with the `com.centurylinklabs.watchtower.enable=true` label (currently just `backend`)

## Troubleshooting

### Watchtower API version error

If you see `client version 1.25 is too old`, add `DOCKER_API_VERSION=1.44` to the watchtower environment in `docker-compose.prod.yml`.

### Watchtower not pulling new images

- Check that `~/.docker/config.json` on the VPS has valid GHCR credentials
- Verify the image name in `docker-compose.prod.yml` matches what `deploy.sh` pushes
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
