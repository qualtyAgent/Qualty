# Qualty

On-demand larp detector for Solana tokens. Paste a contract address, get a domain quality check and AI-powered X/Twitter claim extraction — find out if a token project is building real utility or just larping.

## About

Most Solana token projects make big claims — "we integrate with Raydium", "wallet works", "audited contract" — and most of those claims are never checked. Qualty automates the check. Given a token's contract address, it pulls the project's metadata, classifies the linked website (real domain vs. link-aggregator/free-builder junk), uses Claude to extract the concrete, testable utility claims from the team's X/Twitter, and then runs an experimental browser agent that actually visits the site to verify each claim and return a verdict (`verified`, `larp`, `broken`, etc.).

It's built as a small but production-shaped monorepo: a NestJS backend (cache-aware scan pipeline, BullMQ queue, Playwright + Claude browser agent, real-time monitor process), a React 19 frontend, a public read-only API, and full Docker-based deployment. The codebase is open-sourced as a reference for building agentic, LLM-driven verification systems on top of on-chain and social data.

> For architecture details, project structure, code conventions, and technical reference, see [CLAUDE.md](CLAUDE.md).

## Brand Color

- Core purple accent (web-wide): `#9c48e2`
- Implemented via `frontend/src/index.css` as `--color-brand`

## How It Works

1. **Paste a contract address** (Solana)
2. Qualty fetches token metadata from [DexScreener](https://dexscreener.com) and [pump.fun](https://pump.fun)
3. The linked website is classified against domain blocklists (social links, link aggregators, free site builders)
4. If the token has a linked X/Twitter account, tweets are fetched via [SocialData](https://socialdata.tools) and analyzed by Claude to extract concrete utility claims
5. An experimental browser agent can verify those claims by visiting the project's website
6. Results show the token info, domain quality badge, extracted claims, and verification results

## Tech Stack

| Layer              | Technology                                                     |
| ------------------ | -------------------------------------------------------------- |
| Frontend           | React 19, Vite 7, Tailwind CSS v4, TanStack Router, TypeScript |
| Backend            | NestJS 11, TypeORM, PostgreSQL, TypeScript                     |
| AI                 | Claude (claim extraction + browser agent)                      |
| APIs               | DexScreener (token data), SocialData (X/Twitter data)          |
| Browser Automation | Playwright (Chromium)                                          |

## Setup

```bash
git clone <repo-url>
cd larpscan

# Install dependencies
cd backend && npm install && cd ..
cd frontend && npm install && cd ..
npm install  # root (concurrently for dev script)
```

### Environment Variables

Secrets are managed in [Doppler](https://doppler.com). Install the CLI following the [official instructions for your OS](https://docs.doppler.com/docs/cli), then:

```bash
doppler login
doppler setup    # select project: qualty, config: dev
```

Ask a team member to invite you to the Doppler project — keys for SocialData, Anthropic, AWS, etc. are already configured there. The npm scripts pick up secrets automatically; you don't need to think about it after setup.

Get your own API keys (if setting up a fresh project):
- SocialData: [socialdata.tools](https://socialdata.tools)
- Anthropic: [console.anthropic.com](https://console.anthropic.com)

See [CLAUDE.md](CLAUDE.md) for the full list of environment variables (AWS/DynamoDB, browser agent, etc.).

## Development

```bash
doppler run -- docker compose up -d  # start local Postgres + Valkey + browser
npm run server:dev                   # start backend (terminal 1)
npm run client:dev                   # start frontend (terminal 2)
# ... do your work ...
docker compose down                  # stop containers when done
```

- **Vite** on `http://localhost:5173` — React frontend with hot reload
- **NestJS** on `http://localhost:3000` — API server

Other useful commands:

```bash
npm run dev          # start backend + frontend + monitor together (single terminal)
npm run build        # build both
npm run lint         # lint both
npm run format       # format both with Prettier
docker compose down -v            # stop + delete database (reset DB)
```

Production runs on a VPS via Docker Compose — see [docs/DOCKER.md](docs/DOCKER.md).

## Public API

Read-only endpoint for cached scan results. No authentication required. Never triggers scans — returns only what's already in the database. Interactive docs at [`/docs/api`](https://qualty.io/docs/api).

**Versions:** v2 (recommended) and v1 (backward compat). Only the `quickScanResult` shape differs — v2 uses booleans (`caMatch`/`socialsMatch`), v1 uses string enums (`caStatus`/`socialsStatus`).

### `GET /api/v2/public/tokens/:address`

Returns cached verification and quick scan results for a Solana token.

**Rate limit:** 30 requests per minute per IP.

| Scenario            | Status | Body                               |
| ------------------- | ------ | ---------------------------------- |
| Token found         | `200`  | Response (see below)               |
| Token never scanned | `404`  | `{ "message": "Token not found" }` |
| Rate limit exceeded | `429`  | Throttler error                    |

#### Response shape (v2)

```jsonc
{
  "address": "7akWM6p1RjNELPkRyypr1wzGrrinqsbqdfNP2Zytpump",
  "name": "Qualty",
  "symbol": "QUALTY",
  "image": "https://dd.dexscreener.com/ds-data/tokens/solana/...",

  "fullScanResult": {
    "status": "completed",   // "completed" | "pending" | "not_verified"
    "claims": [
      {
        "claim": "Integrates with Raydium for token swaps",
        "status": "verified", // ClaimStatus | "pending"
        "evidence": "Swap interface loaded and returned a quote"
      }
    ]
  },

  "quickScanResult": {
    "status": "completed",    // "completed" | "not_scanned"
    "caMatch": true,          // boolean | null
    "socialsMatch": true,     // boolean | null
    "siteUnreachable": false  // boolean | null
  }
}
```

#### Example

```bash
curl https://qualty.io/api/v2/public/tokens/7akWM6p1RjNELPkRyypr1wzGrrinqsbqdfNP2Zytpump
```

See [docs/public-api.md](docs/public-api.md) for the full field reference, v1 shape, and integration examples.

## Cost Per Check

| Service              | Cost                                          |
| -------------------- | --------------------------------------------- |
| SocialData           | ~$0.10 (profile + ~500 tweets)                |
| Claude (claims)      | ~$0.01-0.03                                   |
| Browser verification | ~$0.05-0.50 (optional, depends on complexity) |
| **Total**            | **~$0.11-0.63**                               |
