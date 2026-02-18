# Qualty

On-demand larp detector for Solana tokens. Paste a contract address, get a domain quality check and AI-powered X/Twitter claim extraction — find out if a token project is building real utility or just larping.

## How It Works

1. **Paste a contract address** (Solana) or an X/Twitter link
2. Qualty fetches token metadata from [DexScreener](https://dexscreener.com)
3. The linked website is classified against domain blocklists (social links, link aggregators, free site builders)
4. If the token has a linked X/Twitter account, tweets are fetched via [SocialData](https://socialdata.tools) and analyzed by Claude to extract concrete utility claims
5. Results show the token info, domain quality badge, and a list of claimed features with verification hints

### Request Flow

```
React UI → GET /api/v1/claims/:address/extract → NestJS backend
  1. Fetch token data from DexScreener API (pick highest-liquidity pair)
  2. Classify website domain via runTier1() blocklists
  3. If X/Twitter linked → fetch profile + tweets → Claude claim extraction
  4. Stream progress via SSE, return final { token, tier1, twitter } result
```

### Domain Classification

Websites are classified into categories that indicate how serious a project is:

| Category | Examples | Passes? |
|---|---|---|
| **Custom domain** | `myproject.com` | Yes |
| **Developer platform** | `*.vercel.app`, `*.netlify.app`, `*.github.io` | Yes |
| **Social link** | `x.com`, `discord.gg`, `t.me` | No |
| **Link aggregator** | `linktr.ee`, `bio.link` | No |
| **Free web builder** | `*.wixsite.com`, `*.carrd.co`, `*.wordpress.com` | No |

### X/Twitter Claim Extraction

When a token has a linked X account, Qualty:

1. Fetches the profile via SocialData API
2. Fetches tweets using parallel date-range search chunks with cursor pagination
3. Sends all tweet text + bio to Claude for structured claim extraction
4. Returns claims: `{ claim, mentions, verify, details[] }` — each with a browser-agent-friendly verification hint

### Browser Verification Agent (Experimental)

Qualty includes an experimental browser agent that can visit a project's website and verify whether claimed features actually exist. The agent uses a multi-agent architecture:

- **Preflight** — Quick HTTP checks before launching the browser
- **Strategist** — Plans navigation strategy using Claude
- **Investigator** — Drives Playwright browser with tool calls (click, type, scroll, read page, take screenshots)
- **Judge** — Evaluates collected evidence with Claude
- **Learnings** — Cross-claim knowledge transfer between investigations

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite 7, Tailwind CSS v4, TypeScript |
| Backend | NestJS 11 (Express adapter), TypeScript (ES2022), Node.js |
| AI | Claude (claim extraction + browser agent) |
| APIs | DexScreener (token data), SocialData (X/Twitter data) |
| Browser Automation | Playwright (Chromium) |
| Dev Tools | ESLint, Prettier, Nest CLI (dev runner), concurrently |

## Prerequisites

- **Node.js** >= 18
- **npm** >= 8

## Setup

```bash
# Clone the repository
git clone <repo-url>
cd qualty

# Install dependencies for each service
cd backend && npm install && cd ..
cd frontend && npm install && cd ..
npm install  # root (installs concurrently for dev script)
```

### Environment Variables

Create a `.env` file in `backend/`:

```env
# Required for X/Twitter analysis (skip these to run without X analysis)
SOCIALDATA_API_KEY=your_socialdata_api_key
ANTHROPIC_API_KEY=your_anthropic_api_key

# Backend server
PORT=3000 # Nest server port (default: 3000)

# Postgres / TypeORM
DB_HOST=localhost
DB_PORT=5432
DB_USER_NAME=postgres
DB_USER_PASSWORD=postgres
DB_NAME=qualty

# Optional DB tuning
DB_POOL_MAX=20
DB_MIGRATIONS_TABLE=migrations
RUN_DB_MIGRATIONS=true
```

Optional: create `backend/.env.local` for machine-specific overrides (it is loaded after `.env`).

- Without `SOCIALDATA_API_KEY` — X/Twitter analysis is skipped, you still get DexScreener data + domain check
- Without `ANTHROPIC_API_KEY` — claim extraction is skipped
- Both keys are optional — the app works in a reduced mode without them

Get your API keys:
- SocialData: [socialdata.tools](https://socialdata.tools)
- Anthropic: [console.anthropic.com](https://console.anthropic.com)

## Commands

From the repo root:

```bash
npm run dev          # Start both servers: Nest (3000) + Vite (5173)
npm run server:dev   # Start Nest backend only (hot reload via nest start --watch)
npm run client:dev   # Start Vite React frontend only
npm run build        # Build backend and frontend (separate artifacts)
npm run build:backend
npm run build:frontend
npm start            # Alias for backend production start
npm run server:start # Start backend production server only
npm run client:start # Preview frontend production build only
npm run lint         # Lint both frontend and backend
npm run lint:fix     # Lint and auto-fix both
npm run format       # Format both with Prettier
npm run format:check # Check formatting without writing
```

From `backend/`:

```bash
npm run typeorm -- <command> # Run raw TypeORM CLI commands
npm run migration:create    # Create an empty migration file scaffold
npm run migration:generate  # Auto-generate migration from entity/schema diff
npm run migration:run       # Run pending migrations
npm run migration:revert    # Revert the last migration

# Backward-compatible aliases
npm run db:migrate
npm run db:migration:revert
```

### Development

```bash
npm run dev
```

This starts two servers concurrently:
- **Vite** on `http://localhost:5173` — serves the React frontend with hot reload
- **NestJS** on `http://localhost:3000` — API server

Frontend calls the backend directly using `VITE_API_BASE_URL` (default: `http://localhost:3000/api/v1`), so you access the app at `http://localhost:5173` during development.

### Frontend Site Mode

The frontend supports two site modes via `VITE_SITE_MODE`:

- `app` (default) — full scanner UI
- `coming-soon` — public landing page with logo + animation

Examples:

```bash
# Default local behavior (full app)
npm run client:dev

# Local preview of coming-soon page
cd frontend && VITE_SITE_MODE=coming-soon npm run dev

# Explicit local app mode
cd frontend && VITE_SITE_MODE=app npm run dev
```

### Production

```bash
npm run build:backend
npm run server:start
```

- Backend is fully standalone and only serves API routes
- Backend build output: `backend/dist`
- Frontend build output: `frontend/dist`
- Backend default URL: `http://localhost:3000`

## Project Structure

```
qualty/
├── package.json                # Root — convenience scripts, concurrently
├── backend/                    # NestJS server (independent service)
│   ├── package.json            # Backend dependencies and scripts
│   ├── package-lock.json
│   ├── nest-cli.json           # Nest CLI config (watch/build)
│   ├── tsconfig.json           # TypeScript config (ES2022, strict)
│   ├── tsconfig.build.json     # Build config (excludes test files)
│   ├── eslint.config.mjs       # ESLint (Node globals, TypeScript)
│   ├── .prettierrc             # Prettier (single quotes, 120 width)
│   ├── .gitignore              # Ignores node_modules/, logs/, data/, .env
│   ├── .env                    # API keys (not committed)
│   ├── dist/                   # Compiled backend JS output
│   ├── src/
│   │   ├── main.ts             # Nest bootstrap, global pipes + filters
│   │   ├── app.module.ts       # Nest module wiring (controllers/providers)
│   │   ├── controllers/
│   │   │   ├── claims.controller.ts   # GET /api/v1/claims/:address/extract
│   │   │   └── verifications.controller.ts # POST /api/v1/verifications
│   │   ├── validators/
│   │   │   ├── claims.dto.ts          # DTO for :address param
│   │   │   └── verification.dto.ts # DTOs for verifications body
│   │   ├── services/
│   │   │   ├── browser/                    # Shared browser infrastructure (cross-agent)
│   │   │   │   ├── browser.runtime.ts      # Playwright browser singleton runtime
│   │   │   │   └── browser-lifecycle.service.ts # Shutdown hook that closes Chromium
│   │   │   ├── claims.service.ts      # Main pipeline orchestration
│   │   │   ├── token-metadata.service.ts   # DexScreener + pump.fun fetch logic
│   │   │   ├── twitter-agent/              # Twitter agent (SocialData + Claude)
│   │   │   └── browser-agent/              # Browser agent (Playwright + Claude)
│   │   ├── types/
│   │   │   ├── token.ts                    # Shared token metadata type
│   │   │   ├── twitter.ts                  # Shared X/Twitter analysis types
│   │   │   └── verification.ts             # Shared browser verification types
│   │   └── utils/
│   │       ├── domain.ts                   # runTier1() domain classification
│   │       ├── sse.ts                      # SSE helper + withSse() error wrapper
│   │       ├── global-exception.filter.ts  # Global error handler (non-SSE routes)
│   │       ├── api-validation.pipe.ts      # Global DTO validation + error formatting
│   │       └── twitter.ts                  # twitter URL/handle helpers
│   ├── logs/                   # Browser agent verification logs (not committed)
│   └── data/                   # Persistent data (learnings JSON, not committed)
├── frontend/                   # React app (independent service)
│   ├── package.json            # Frontend dependencies and scripts
│   ├── package-lock.json
│   ├── tsconfig.json           # TypeScript config (ESNext, JSX, noEmit)
│   ├── vite.config.ts          # Vite — React plugin + Tailwind v4
│   ├── eslint.config.js        # ESLint (React hooks, browser globals)
│   ├── .prettierrc             # Prettier (double quotes, Tailwind plugin)
│   ├── .gitignore              # Ignores node_modules/, .env
│   ├── index.html              # Vite HTML entry point
│   ├── dist/                   # Production frontend bundle
│   └── src/
│       ├── App.tsx             # Main page — form, state, SSE log, results
│       ├── main.tsx            # React entry point
│       ├── index.css           # Tailwind v4 @import + @theme (brand colors, animations)
│       ├── api/
│       │   └── client.ts       # API client — SSE stream reader, typed responses
│       ├── components/
│       │   ├── TokenCard.tsx    # Token info card (image, name, links, market data)
│       │   ├── TwitterClaims.tsx # X claims list
│       │   ├── ClaimVerification.tsx # Browser agent results
│       │   └── DomainBadge.tsx  # Domain quality badge (Custom/Developer/Rejected)
│       ├── constants/
│       │   └── api.ts          # API URL constants
│       └── utils/
│           └── string.ts       # Display helpers (cleanUrl, shortenAddress, formatUsd)
```

## API Endpoints

### `GET /api/v1/claims/:address/extract`

Main endpoint. Accepts a Solana token contract address or an X/Twitter URL. Returns results via Server-Sent Events (SSE).

**SSE event types:**
- `{ type: "log", message: "..." }` — progress updates (streamed as each step completes)
- `{ type: "result", data: { token, tier1, twitter } }` — final result

**Example:**
```bash
curl -N http://localhost:3000/api/v1/claims/<token-address>/extract
```

**Response data shape:**
```json
{
  "token": {
    "address": "AbC12...",
    "name": "ExampleToken",
    "symbol": "EXT",
    "image": "https://...",
    "website": "https://exampletoken.com/",
    "websites": [{ "url": "https://exampletoken.com/", "label": "Website" }],
    "twitter": "https://x.com/exampletoken",
    "telegram": "https://t.me/exampletoken",
    "marketCap": 45000,
    "liquidity": 12000,
    "dexUrl": "https://dexscreener.com/solana/..."
  },
  "tier1": {
    "passed": true,
    "domainType": "custom"
  },
  "twitter": {
    "handle": "exampletoken",
    "bio": "Building the future of decentralized...",
    "followers": 1200,
    "claims": [
      {
        "claim": "Token staking",
        "mentions": 8,
        "verify": "Click 'Staking' in nav, look for staking interface",
        "details": ["Variable APY rates", "Lock period options"]
      }
    ],
    "cost": {
      "socialData": 0.1002,
      "llm": 0.0234,
      "total": 0.1236
    }
  }
}
```

### `POST /api/v1/verifications`

Testing endpoint for the browser verification agent. Bypasses the full token check pipeline.

**Request body:**
```json
{
  "url": "https://example.com",
  "claims": [
    { "claim": "Token swap", "verify": "Click Swap in nav, look for token input" }
  ]
}
```

Claims must be objects with both fields, e.g. `[{ "claim": "Token swap", "verify": "Open swap UI and confirm token inputs are present" }]`.

## Design & Styling

- **Dark theme** with layered surface colors (`surface-0` through `surface-3`)
- **Brand color**: `#7c5cfc` (purple) — available as `bg-brand`, `text-brand`, etc.
- **Tailwind CSS v4** — configured via `@theme` block in `index.css` (no `tailwind.config.js`)
- **Custom animations**: fade-in for results, glow effects on inputs and buttons
- **Fonts**: System sans-serif, monospace for addresses and logs

## Cost Per Check

Each token check with X analysis costs approximately:

| Service | Cost |
|---|---|
| DexScreener | Free (no API key needed) |
| SocialData | ~$0.10 (profile + ~500 tweets at $0.0002/item) |
| Claude | ~$0.01-0.03 (depends on tweet volume) |
| **Total** | **~$0.11-0.13** |

Browser agent verification (when used separately) adds ~$0.05-0.50 depending on complexity.
