# Docker

## Setup

```bash
cp .env.example .env     # fill in API keys and DB password
```

## Typical workflow

```bash
docker compose up -d                                # start DB
npm run server:dev                                 # start backend (terminal 1)
npm run client:dev                                 # start frontend (terminal 2)
VITE_SITE_MODE=coming-soon npm run client:dev      # start frontend with coming soon bypass (terminal 2)
# ... do your work ...
docker compose down               # stop DB when done
```

## All commands

```bash
docker compose up -d              # start DB
docker compose down               # stop DB
docker compose down -v            # stop + delete database (reset DB)
```

## Observability (Prometheus + Grafana)

```bash
# terminal 1
npm run server:dev

# terminal 2
docker compose up -d db
docker compose -f docker-compose.yml -f docker-compose.observability.yml up -d prometheus grafana postgres-exporter

# stop observability stack when done
docker compose -f docker-compose.yml -f docker-compose.observability.yml down
```

- Grafana: `http://localhost:3001`
- Prometheus: `http://localhost:9090`
- Full guide: `docs/observability.md`

## Langfuse (LLM tracing)

```bash
docker compose -f docker-compose.langfuse.yml up -d

# stop when done
docker compose -f docker-compose.langfuse.yml down
```

- Langfuse UI: `http://localhost:3002`
- Access on VPS via SSH tunnel: `ssh -L 3002:localhost:3002 user@your-vps`
