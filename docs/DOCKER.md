# Docker

## Setup

```bash
cp .env.example .env     # fill in API keys and DB password
```

## Typical workflow

```bash
docker compose up -d              # start DB
npm run server:dev                # start backend (terminal 1)
npm run client:dev                # start frontend (terminal 2)
# ... do your work ...
docker compose down               # stop DB when done
```

## All commands

```bash
docker compose up -d              # start DB
docker compose down               # stop DB
docker compose down -v            # stop + delete database (reset DB)
```
