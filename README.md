# Qualty

On-demand larp detector for Solana tokens. Paste a contract address, get a domain quality check and AI-powered X/Twitter claim extraction — find out if a token project is building real utility or just larping.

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

Create a `.env` file in `backend/`:

```env
# Required for X/Twitter analysis (skip to run without)
SOCIALDATA_API_KEY=your_socialdata_api_key
ANTHROPIC_API_KEY=your_anthropic_api_key

# Postgres (DB name becomes {prefix}-dev locally, {prefix}-prod in production)
DB_HOST=localhost
DB_PORT=5432
DB_USER_NAME=postgres
DB_USER_PASSWORD=postgres
DB_NAME_PREFIX=qualty
RUN_DB_MIGRATIONS=true
```

Optional: create `backend/.env.local` for machine-specific overrides.

- Without `SOCIALDATA_API_KEY` — X/Twitter analysis is skipped, you still get token data + domain check
- Without `ANTHROPIC_API_KEY` — claim extraction is skipped

Get your API keys:
- SocialData: [socialdata.tools](https://socialdata.tools)
- Anthropic: [console.anthropic.com](https://console.anthropic.com)

See [CLAUDE.md](CLAUDE.md) for the full list of environment variables (AWS/DynamoDB, browser agent, etc.).

## Development

```bash
docker compose up -d              # start local Postgres
npm run server:dev                # start backend (terminal 1)
npm run client:dev                # start frontend (terminal 2)
# ... do your work ...
docker compose down               # stop DB when done
```

- **Vite** on `http://localhost:5173` — React frontend with hot reload
- **NestJS** on `http://localhost:3000` — API server

Other useful commands:

```bash
npm run dev          # start backend + frontend together (single terminal)
npm run build        # build both
npm run lint         # lint both
npm run format       # format both with Prettier
docker compose down -v            # stop + delete database (reset DB)
```

Production runs on a VPS via Docker Compose — see [docs/DOCKER.md](docs/DOCKER.md).

## Public API

Read-only endpoint for cached scan results. No authentication required. Never triggers scans — returns only what's already in the database.

### `GET /api/v1/public/tokens/:address`

Returns cached verification and quick scan results for a Solana token.

**Rate limit:** 30 requests per minute per IP.

| Scenario            | Status | Body                               |
| ------------------- | ------ | ---------------------------------- |
| Token found         | `200`  | `PublicApiResponse` (see below)    |
| Token never scanned | `404`  | `{ "message": "Token not found" }` |
| Rate limit exceeded | `429`  | Throttler error                    |

#### Response shape

```jsonc
{
  "address": "7akWM6p1RjNELPkRyypr1wzGrrinqsbqdfNP2Zytpump",
  "symbol": "QUALTY",
  "image": "https://dd.dexscreener.com/ds-data/tokens/solana/...",

  // Full scan verification (claims + browser agent verdicts)
  "verification": {
    // "completed" | "pending" | "not_verified"
    "status": "completed",
    "claims": [
      {
        "claim": "Integrates with Raydium for token swaps",
        // "verified" | "broken" | "larp" | "untestable" |
        // "site_not_functioning" | "inconclusive" | "verifying"
        "status": "verified",
        "evidence": "Swap interface loaded and returned a quote"
      }
    ]
  },

  // Quick scan (website crawl for CA + socials)
  "quickScan": {
    // "completed" | "not_scanned"
    "status": "completed",
    // "match" | "mismatch" | "not_found"
    "caStatus": "match",
    "socialsStatus": "match",
    "siteUnreachable": false
  }
}
```

#### Verification statuses

| `verification.status` | Meaning                                                                       |
| --------------------- | ----------------------------------------------------------------------------- |
| `completed`           | All claims verified by browser agent — verdicts are final                     |
| `pending`             | Claims extracted but not all verified yet (claims have `status: "verifying"`) |
| `not_verified`        | No full scan has been run — `claims` array is empty                           |

#### Quick scan statuses

| `quickScan.status` | Meaning                                                                          |
| ------------------ | -------------------------------------------------------------------------------- |
| `completed`        | Website was crawled — `caStatus`, `socialsStatus`, `siteUnreachable` are present |
| `not_scanned`      | No quick scan has been run                                                       |

#### Example

```bash
curl https://qualty.io/api/v1/public/tokens/7akWM6p1RjNELPkRyypr1wzGrrinqsbqdfNP2Zytpump
```

## Cost Per Check

| Service              | Cost                                          |
| -------------------- | --------------------------------------------- |
| SocialData           | ~$0.10 (profile + ~500 tweets)                |
| Claude (claims)      | ~$0.01-0.03                                   |
| Browser verification | ~$0.05-0.50 (optional, depends on complexity) |
| **Total**            | **~$0.11-0.63**                               |
