# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev       # Start dev server with tsx (auto-reloads on TS changes)
npm run build     # Compile TypeScript to dist/
npm start         # Run production build from dist/index.js
```

No test runner or linter is configured.

## Environment Variables

Required in `.env` (both optional — X analysis is skipped without them):

- `SOCIALDATA_API_KEY` — SocialData.tools API key for X/Twitter data
- `ANTHROPIC_API_KEY` — Anthropic API key for Claude Haiku analysis
- `PORT` — Server port (default: 3000)

## Architecture

LarpScan is a token larp detector. Users paste a token contract address (Solana or Base), the server fetches metadata from DexScreener, checks whether the linked website is a real domain or junk, and optionally analyzes the X/Twitter account with Claude Haiku.

**Request flow:**

```
Browser (check.js) → GET /api/check/:address → src/index.ts
  1. Detect chain from address format (0x → Base, otherwise Solana)
  2. Fetch token data from DexScreener API (highest-liquidity pair)
  3. Run domain classification via runTier1() from filter.ts
  4. If twitter URL exists, run analyzeTwitter() from twitter.ts
     → SocialData API (profile + tweets) → Claude Haiku (classification)
  5. Return { token, tier1, twitter }
```

**Backend (`src/`):**
- `index.ts` — Express server, single API endpoint, DexScreener fetch logic, chain auto-detection
- `filter.ts` — `runTier1()` classifies website domains against hardcoded blocklists. Domains pass as "custom" or "developer", or get rejected as "social", "aggregator", or "free-builder"
- `twitter.ts` — `analyzeTwitter()` fetches X profile + tweets from SocialData API, sends to Claude Haiku for verdict (legit/suspicious/meme), returns structured analysis with claims and red flags
- `types.ts` — `Token`, `TwitterAnalysis` interfaces

**Frontend (`public/`):** Vanilla HTML/CSS/JS served as static files. No build step. Dark theme, single-page form with result card + X analysis rendering.

## Key Details

- DexScreener API: `https://api.dexscreener.com/tokens/v1/{chain}/{address}` — returns array of pairs, we pick highest liquidity
- SocialData API: `https://api.socialdata.tools/twitter/user/{handle}` for profile, `/twitter/user/{id}/tweets` for tweets
- LLM: Claude Haiku (`claude-haiku-4-5-20251001`) with structured JSON prompt, strips markdown fences before parsing
- Chain detection: address starting with `0x` → "base", everything else → "solana"
- Domain blocklists in `filter.ts` are the core business logic — social domains, aggregator domains, free builder suffixes, and developer platform suffixes
- Static files served with no-cache headers to prevent browser caching stale JS
- TypeScript strict mode enabled, target ES2022, output to `dist/`
- Server runs on port 3000 (configurable via PORT env var)
