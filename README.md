# LarpScan

On-demand larp detector for Solana & Base tokens. Paste a contract address, get token data, a domain quality check, and AI-powered X/Twitter analysis — instantly see if the project has a real website or just links to social media / free builders.

## How it works

1. You enter a token contract address (Solana or Base)
2. LarpScan detects the chain and fetches token metadata from the DexScreener API
3. The linked website URL is checked against domain classification rules:
   - **Custom Domain** — owns a real domain (e.g. `myproject.com`)
   - **Dev Platform** — hosted on Vercel, Netlify, GitHub Pages, etc.
   - **Rejected** — social links, link aggregators (Linktree), or free web builders (Wix, Carrd) posing as a "website"
4. If the token has a linked X/Twitter account, the bio and recent tweets are analyzed by Claude Haiku to classify the project as **legit**, **suspicious**, or **meme**

## Domain classification

| Category | Examples | Verdict |
|---|---|---|
| Custom domain | `mytoken.com`, `app.mytoken.xyz` | Pass |
| Developer platform | `.vercel.app`, `.netlify.app`, `.pages.dev`, `.github.io` | Pass |
| Social link | `x.com`, `t.me`, `discord.gg`, `reddit.com` | Reject |
| Link aggregator | `linktr.ee`, `bio.link`, `beacons.ai` | Reject |
| Free web builder | `.wixsite.com`, `.carrd.co`, `.wordpress.com` | Reject |

## X/Twitter analysis

When a token has a linked X account, LarpScan fetches the profile and recent tweets via SocialData, then sends them to Claude Haiku for classification:

| Verdict | Meaning |
|---|---|
| **Legit** | Makes specific, credible technical claims (SDK, protocol, audits, real product) |
| **Suspicious** | Some tech claims but vague, unverifiable, or mixed with excessive hype |
| **Meme** | Pure meme, hype, engagement farming, no real utility claims |

The analysis also extracts specific **claims** and **red flags** from the account.

## Tech stack

- **Backend:** Node.js + Express + TypeScript
- **Frontend:** React + Vite + Tailwind CSS v4
- **Data source:** [DexScreener API](https://docs.dexscreener.com)
- **X/Twitter data:** [SocialData.tools](https://socialdata.tools)
- **AI analysis:** [Anthropic Claude Haiku](https://docs.anthropic.com)

## Setup

```bash
git clone https://github.com/yourusername/larpscan.git
cd larpscan
npm install
```

Create a `.env` file:

```env
SOCIALDATA_API_KEY=your_socialdata_key
ANTHROPIC_API_KEY=your_anthropic_key
```

Both keys are optional — without them, X analysis is skipped and the tool still works for domain checks.

## Usage

```bash
# Development — starts Express (3000) + Vite (5173)
npm run dev

# Production
npm run build
npm start
```

In development, open `http://localhost:5173`. In production, open `http://localhost:3000`. Paste a token contract address.

## API

### `GET /api/check/:address`

Returns token metadata, domain check result, and X/Twitter analysis.

**Example:**

```
GET /api/check/2EYvskXTncMS11vejJcWHh8fPaCFy6bzDcVnmofEpump
```

```json
{
  "token": {
    "address": "2EYvskXTncMS11vejJcWHh8fPaCFy6bzDcVnmofEpump",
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
    "verdict": "legit",
    "confidence": 78,
    "claims": ["Livestream infrastructure for pump.fun"],
    "redFlags": [],
    "summary": "Project makes specific technical claims about livestream infrastructure."
  }
}
```

## Project structure

```
client/                    # React frontend (Vite + Tailwind v4)
  index.html               # HTML shell — React mounts into #root
  vite.config.ts           # Vite config with API proxy + Tailwind plugin
  tsconfig.json            # TypeScript config for React/JSX
  src/
    main.tsx               # Entry point — renders <App />
    App.tsx                 # Page layout, form, state, pulsating bg spheres
    index.css              # Tailwind @import + @theme (brand colors, animations)
    utils.ts               # Display helpers (cleanUrl, shortenAddress, formatUsd)
    api/
      client.ts            # Typed API client — checkToken()
    components/
      TokenCard.tsx         # Token info card (image, name, badges, links, meta)
      TwitterClaims.tsx     # X claims bullet list section
      ChainBadge.tsx        # Solana / Base chain pill badge
      DomainBadge.tsx       # Domain quality pill badge
src/                       # Express backend
  index.ts                 # Express server + /api/check endpoint + DexScreener fetch
  filter.ts                # Domain classification logic
  twitter.ts               # SocialData API + Claude Haiku analysis
  types.ts                 # TypeScript interfaces (Token, TwitterAnalysis)
```

## License

MIT
