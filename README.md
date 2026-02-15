# LarpScan

On-demand larp detector for Solana & Base tokens. Paste a contract address, get a domain quality check and AI-powered X/Twitter claim extraction — find out if a token project is building real utility or just larping.

## How It Works

1. **Paste a contract address** (Solana or Base) or an X/Twitter link
2. LarpScan fetches token metadata from [DexScreener](https://dexscreener.com)
3. The linked website is classified against domain blocklists (social links, link aggregators, free site builders)
4. If the token has a linked X/Twitter account, tweets are fetched via [SocialData](https://socialdata.tools) and analyzed by Claude Sonnet to extract concrete utility claims
5. Results show the token info, domain quality badge, and a list of claimed features with verification hints

### Request Flow

```
React UI → GET /api/check/:address → Express backend
  1. Detect chain from address format (0x → Base, otherwise Solana)
  2. Fetch token data from DexScreener API (pick highest-liquidity pair)
  3. Classify website domain via runTier1() blocklists
  4. If X/Twitter linked → fetch profile + tweets → Claude Sonnet claim extraction
  5. Stream progress via SSE, return final { token, tier1, twitter } result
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

When a token has a linked X account, LarpScan:

1. Fetches the profile via SocialData API
2. Fetches tweets using parallel date-range search chunks (4 concurrent time windows) with cursor pagination
3. Filters out retweets/quotes, scores tweets by signal keywords (feature, widget, tool, launch...) vs noise (gm, lfg, airdrop...)
4. Sends the top 50 highest-scoring tweets + bio to Claude Sonnet
5. Sonnet returns structured claims: `{ claim, mentions, verify, details[] }` — each with a browser-agent-friendly verification hint

### Browser Verification Agent (Experimental)

LarpScan includes an experimental browser agent that can visit a project's website and verify whether claimed features actually exist. There are three agent versions (v1, v2, v3) accessible through the "Test Browser Agent" UI. The v3 agent uses a multi-agent architecture:

- **Preflight** — Quick HTTP checks before launching the browser
- **Strategist** — Plans navigation strategy using Claude Sonnet
- **Investigator** — Drives Playwright browser with tool calls (click, type, scroll, read page, take screenshots)
- **Judge** — Evaluates collected evidence with Claude Opus
- **Learnings** — Cross-claim knowledge transfer between investigations

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite 7, Tailwind CSS v4, TypeScript |
| Backend | Express 4, TypeScript (ES2022), Node.js |
| AI | Claude Sonnet 4.5 (claim extraction), Claude Opus (browser agent judge) |
| APIs | DexScreener (token data), SocialData (X/Twitter data) |
| Browser Automation | Playwright (Chromium) |
| Dev Tools | ESLint, Prettier, tsx (dev runner), concurrently |

## Prerequisites

- **Node.js** >= 18
- **npm** >= 8

## Setup

```bash
# Clone the repository
git clone <repo-url>
cd larpscan

# Install dependencies
npm install
```

### Environment Variables

Create a `.env` file in the project root:

```env
# Required for X/Twitter analysis (skip these to run without X analysis)
SOCIALDATA_API_KEY=your_socialdata_api_key
ANTHROPIC_API_KEY=your_anthropic_api_key

# Optional
PORT=3000                # Express server port (default: 3000)
```

- Without `SOCIALDATA_API_KEY` — X/Twitter analysis is skipped, you still get DexScreener data + domain check
- Without `ANTHROPIC_API_KEY` — claim extraction is skipped
- Both keys are optional — the app works in a reduced mode without them

Get your API keys:
- SocialData: [socialdata.tools](https://socialdata.tools)
- Anthropic: [console.anthropic.com](https://console.anthropic.com)

## Commands

```bash
npm run dev          # Start both servers: Express (3000) + Vite (5173)
npm run server:dev   # Start Express backend only (via tsx)
npm run client:dev   # Start Vite React frontend only
npm run build        # Compile TypeScript backend + Vite React frontend
npm start            # Run production build from dist/index.js
```

### Development

```bash
npm run dev
```

This starts two servers concurrently:
- **Vite** on `http://localhost:5173` — serves the React frontend with hot reload
- **Express** on `http://localhost:3000` — API server

Vite proxies all `/api/*` requests to Express, so you access the app at `http://localhost:5173` during development.

### Production

```bash
npm run build
npm start
```

- `npm run build` runs `tsc` (backend → `dist/`) and `vite build` (frontend → `dist/client/`)
- `npm start` runs `node dist/index.js` — Express serves the frontend from `dist/client/` and handles API requests
- Access the app at `http://localhost:3000`

## Project Structure

```
larpscan/
├── backend/                    # Express server (TypeScript, compiles to dist/)
│   ├── index.ts                # Server entry — routes, DexScreener fetch, SSE streaming
│   ├── domainCheck.ts          # runTier1() — domain classification against blocklists
│   ├── xCheck.ts               # analyzeTwitter() — SocialData fetch + Claude Sonnet claims
│   ├── types.ts                # Shared TypeScript interfaces (Token, TwitterAnalysis, etc.)
│   ├── browser.ts              # Playwright browser singleton (lazy-launched Chromium)
│   ├── _archived/              # Disabled v1/v2 browser agents (excluded from build)
│   │   ├── browserAgent-v1.ts  # v1 browser agent (archived)
│   │   └── browserAgent-v2.ts  # v2 browser agent (archived)
│   └── browserAgent3/          # v3 multi-agent browser verification (active)
│       ├── orchestrator.ts     # Main pipeline: Preflight → Strategist → Investigator → Judge
│       ├── agents.ts           # Strategist + Judge agent prompts and LLM calls
│       ├── investigator.ts     # Browser-driving agent with tool-use loop
│       ├── preflight.ts        # HTTP pre-checks before browser launch
│       ├── learnings.ts        # Cross-claim knowledge transfer
│       ├── config.ts           # Step limits, timeouts, LLM cost rates
│       ├── logger.ts           # Structured logging utility
│       ├── types.ts            # Agent-specific type definitions
│       ├── tools/              # Playwright tool implementations
│       │   ├── click.ts        # Click elements by selector
│       │   ├── typeText.ts     # Type into input fields
│       │   ├── scrollDown.ts   # Scroll the page
│       │   ├── readPageText.ts # Extract visible text content
│       │   ├── gotoUrl.ts      # Navigate to URLs
│       │   ├── openTab.ts      # Open new browser tabs
│       │   ├── httpRequest.ts  # Direct HTTP requests
│       │   ├── runJavascript.ts# Execute JS in page context
│       │   ├── reportEvidence.ts  # Submit evidence artifacts
│       │   ├── requestGuidance.ts # Ask strategist for help
│       │   ├── dismissOverlay.ts  # Close popups/modals
│       │   ├── executeTool.ts  # Tool dispatch router
│       │   └── registry.ts     # Tool definitions for LLM function calling
│       └── utils/              # Helper utilities
│           ├── screenshot.ts   # Screenshot capture
│           ├── domSummary.ts   # DOM content summarization
│           ├── progress.ts     # Progress tracking
│           └── safeUrl.ts      # URL validation
├── src/                        # React frontend (Vite, builds to dist/client/)
│   ├── App.tsx                 # Main page — form, state, SSE log, results
│   ├── main.tsx                # React entry point
│   ├── index.css               # Tailwind v4 @import + @theme (brand colors, animations)
│   ├── api/
│   │   └── client.ts           # API client — SSE stream reader, typed responses
│   ├── components/
│   │   ├── TokenCard.tsx       # Token info card (image, name, chain badge, links, market data)
│   │   ├── TwitterClaims.tsx   # X claims list with "Send to Browser Agent" button
│   │   ├── ClaimVerification.tsx # Browser agent results (verified/unverified/inconclusive)
│   │   ├── ChainBadge.tsx      # Solana (purple) / Base (blue) pill badge
│   │   └── DomainBadge.tsx     # Domain quality badge (Custom/Developer/Rejected)
│   ├── constants/
│   │   └── api.ts              # API URL constants
│   └── utils.ts                # Display helpers (cleanUrl, shortenAddress, formatUsd)
├── vite.config.ts              # Vite config — React plugin, Tailwind v4 plugin, API proxy
├── tsconfig.json               # Backend TypeScript config (ES2022, strict, → dist/)
├── tsconfig.app.json           # Frontend TypeScript config (used by Vite)
├── package.json                # Dependencies and scripts
├── .env                        # API keys (not committed)
├── .gitignore                  # Ignores node_modules/, dist/, .env, logs/
└── CLAUDE.md                   # AI assistant instructions for this codebase
```

## API Endpoints

### `GET /api/check/:address`

Main endpoint. Accepts a Solana/Base token contract address or an X/Twitter URL. Returns results via Server-Sent Events (SSE).

**SSE event types:**
- `{ type: "log", message: "..." }` — progress updates (streamed as each step completes)
- `{ type: "result", data: { token, tier1, twitter } }` — final result

**Example:**
```bash
curl -N http://localhost:3000/api/check/2EYvskXTncMS11vejJcWHh8fPaCFy6bzDcVnmofEpump
```

**Response data shape:**
```json
{
  "token": {
    "address": "2EYvsk...",
    "chain": "solana",
    "name": "streamdotfun",
    "symbol": "STREAM",
    "image": "https://...",
    "website": "https://streamdotfun.com/",
    "websites": [{ "url": "https://streamdotfun.com/", "label": "Website" }],
    "twitter": "https://x.com/streamdotfun",
    "telegram": "https://t.me/streamdotfun_entry",
    "marketCap": 45000,
    "liquidity": 12000,
    "dexUrl": "https://dexscreener.com/solana/..."
  },
  "tier1": {
    "passed": true,
    "domainType": "custom"
  },
  "twitter": {
    "handle": "streamdotfun",
    "bio": "Powering pump.fun livestreams...",
    "followers": 1200,
    "claims": [
      {
        "claim": "Livestream widget",
        "mentions": 12,
        "verify": "Click 'Widgets' in nav, look for livestream embed builder",
        "details": ["Custom overlay themes", "Chat integration"]
      }
    ],
    "cost": {
      "socialData": 0.1002,
      "sonnet": 0.0234,
      "total": 0.1236
    }
  }
}
```

### `POST /api/test-verify`

Testing endpoint for the v3 browser verification agent. Bypasses the full token check pipeline.

**Request body:**
```json
{
  "url": "https://example.com",
  "claims": [
    { "claim": "Token swap", "verify": "Click Swap in nav, look for token input" }
  ]
}
```

Claims can also be plain strings (`["Token swap", "Staking feature"]`) — the backend auto-converts them.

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
| Claude Sonnet | ~$0.01-0.03 (depends on tweet volume) |
| **Total** | **~$0.11-0.13** |

Browser agent verification (when used separately) adds ~$0.05-0.50 depending on complexity and agent version.
