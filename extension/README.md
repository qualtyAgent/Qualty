# Qualty Browser Extension (MVP)

Injects a Qualty badge onto Solana DEX trading UIs. Hovering the badge fetches
fresh scan results from the `GET /api/v2/public/tokens/:address` endpoint.

## Supported DEXes (MVP)

- pump.fun
- dexscreener.com
- axiom.trade (token detail pages only — the `/pulse` list view is skipped)
- gmgn.ai
- padre.gg

Each is handled by its own adapter under `src/content/adapters/`. The adapter
extracts the mint from the URL or DOM and picks the element near which the
badge should appear.

## Architecture

```
[DEX page]
    ↓ content script detects mint + anchor (on hover)
    ↓ chrome.runtime.sendMessage({type: "scan", address})
[background service worker — stateless proxy]
    ↓ fetch https://qualty.io/api/v2/public/tokens/:address
    ↓ (MV3 bypasses CORS for hosts in host_permissions)
[response rendered into shadow-DOM overlay]
```

The service worker is intentionally cacheless — every hover triggers a fresh
fetch so transitions like `not_verified → extracting → pending → completed`
reflect immediately without waiting for a TTL to expire. No `storage`
permission is requested and nothing is persisted client-side.

The overlay lives inside a **closed Shadow DOM** so the DEX page's global CSS
can't bleed into the UI, our styles can't leak back out, and the DEX page's JS
can't reach in via `host.shadowRoot` to introspect our rendered state or
simulate clicks on the pill. Tailwind styles are compiled once by Vite and
fetched into each shadow root at mount time.

## Development

```bash
npm install
npm run build    # emits dist/
```

Then:

1. Open `chrome://extensions` in Chrome (Edge/Brave also work).
2. Enable **Developer mode**.
3. Click **Load unpacked** and pick `extension/dist/`.
4. Ensure the Qualty backend is running at `http://localhost:3000` (e.g.
   `npm run server:dev` from the repo root), and that the v2 public API
   returns data for the token you want to test.

After any source change: `npm run build`, then click the reload icon on the
extension's entry in `chrome://extensions` and reopen the DEX tab.

## Production build

```bash
npm run build    # dist/ ready for Chrome Web Store upload
npm run zip      # dist/ zipped into qualty-extension.zip
```

Production builds set `API_BASE_URL` to `https://qualty.io/api/v2` and the
dashboard link to `https://qualty.io/dashboard`.

## Files to know

- `manifest.config.ts` — MV3 manifest (content script `matches`, `host_permissions`).
- `src/background/service-worker.ts` — stateless outbound-fetch proxy.
- `src/content/adapters/*.ts` — per-DEX address detection + anchor selector.
- `src/content/overlay/QualtyBadge.tsx` — the pill icon + hover trigger.
- `src/content/overlay/ScanCard.tsx` — hover card for completed/no-claims/no-twitter scans.
- `src/content/overlay/NotVerifiedCard.tsx` — hover card when the token hasn't been scanned yet.
- `src/content/overlay/InProgressCard.tsx` — hover card while a scan is still running.
- `src/shared/types.ts` — duplicated v2 DTO shape (keep in sync with
  `backend/src/public-api/v2/v2.dto.ts`).
