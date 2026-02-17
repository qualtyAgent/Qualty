# Docker

## Setup

```bash
cp .env.example .env     # fill in API keys and DB password
```

## Typical workflow

```bash
docker compose up -d              # start DB + backend
docker compose logs -f backend    # watch logs (Ctrl+C to stop watching)
npm run client:dev                # start frontend (separate terminal)
# ... do your work ...
docker compose down               # stop when done
```

## All commands

```bash
docker compose up -d              # start DB + backend
docker compose down               # stop
docker compose down -v            # stop + delete database (reset DB)
docker compose logs -f backend    # see backend logs
docker compose build backend      # rebuild after npm dependency changes
docker compose restart backend    # restart backend without rebuilding
```
