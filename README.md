# LarpScan

On-demand larp detector for [pump.fun](https://pump.fun) tokens. Paste a contract address, get token data and a domain quality check — instantly see if the project has a real website or just links to social media / free builders.

## How it works

1. You enter a token mint (contract address)
2. LarpScan fetches token metadata from the pump.fun API
3. The linked website URL is checked against domain classification rules:
   - **Custom Domain** — owns a real domain (e.g. `myproject.com`)
   - **Dev Platform** — hosted on Vercel, Netlify, GitHub Pages, etc.
   - **Rejected** — social links, link aggregators (Linktree), or free web builders (Wix, Carrd) posing as a "website"

## Domain classification

| Category | Examples | Verdict |
|---|---|---|
| Custom domain | `mytoken.com`, `app.mytoken.xyz` | Pass |
| Developer platform | `.vercel.app`, `.netlify.app`, `.pages.dev`, `.github.io` | Pass |
| Social link | `x.com`, `t.me`, `discord.gg`, `reddit.com` | Reject |
| Link aggregator | `linktr.ee`, `bio.link`, `beacons.ai` | Reject |
| Free web builder | `.wixsite.com`, `.carrd.co`, `.wordpress.com` | Reject |

## Tech stack

- **Backend:** Node.js + Express + TypeScript
- **Frontend:** Vanilla HTML/CSS/JS
- **Data source:** [pump.fun API](https://frontend-api-v3.pump.fun)

## Setup

```bash
git clone https://github.com/yourusername/larpscan.git
cd larpscan
npm install
```

## Usage

```bash
# Development (auto-reloads)
npm run dev

# Production
npm run build
npm start
```

Open `http://localhost:3000` and paste a token mint address.

## API

### `GET /api/check/:mint`

Returns token metadata and domain check result.

**Example:**

```
GET /api/check/2EYvskXTncMS11vejJcWHh8fPaCFy6bzDcVnmofEpump
```

```json
{
  "token": {
    "mint": "2EYvskXTncMS11vejJcWHh8fPaCFy6bzDcVnmofEpump",
    "name": "streamdotfun",
    "symbol": "STREAM",
    "description": "Powering pump.fun livestreams...",
    "image": "https://ipfs.io/ipfs/...",
    "website": "https://streamdotfun.com/",
    "twitter": "https://x.com/streamdotfun",
    "telegram": "https://t.me/streamdotfun_entry",
    "creator": "5NAdJ...jUtK6",
    "marketCapSol": 137.54
  },
  "tier1": {
    "passed": true,
    "domainType": "custom"
  }
}
```

## Project structure

```
public/
  index.html      # Single-page UI
  check.js        # Frontend logic
  style.css       # Styles
src/
  index.ts        # Express server + /api/check endpoint
  filter.ts       # Domain classification logic
  types.ts        # TypeScript interfaces
```

## License

MIT
