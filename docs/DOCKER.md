# Docker

## Setup

Secrets live in Doppler. Install the CLI following the [official instructions for your OS](https://docs.doppler.com/docs/cli), then:

```bash
doppler login
doppler setup    # select project: qualty, config: dev
```

The npm scripts pull secrets automatically. The only command that still needs `doppler run --` is `docker compose` (so Compose can interpolate `${VAR}` from the shell).

## Typical workflow

```bash
doppler run -- docker compose up -d  # start DB + Valkey + browser
npm run server:dev                   # start backend (terminal 1)
npm run client:dev                   # start frontend (terminal 2)
# ... do your work ...
docker compose down                  # stop containers when done
```

## All commands

```bash
doppler run -- docker compose up -d  # start containers
docker compose down                  # stop containers
docker compose down -v               # stop + delete database (reset DB)
```

## Observability (Prometheus + Grafana)

`DOCKER_GID` is machine-specific and lives outside Doppler. Pass it inline (macOS shown; Linux uses `stat -c '%g'`):

```bash
# terminal 1
npm run server:dev

# terminal 2
doppler run -- docker compose up -d db
DOCKER_GID=$(stat -f '%g' /var/run/docker.sock) doppler run -- \
  docker compose -f docker-compose.yml -f docker-compose.observability.yml up -d prometheus grafana postgres-exporter
```

- Grafana: `http://localhost:9091`
- Prometheus: `http://localhost:9090`
- Full guide: `docs/observability.md`
