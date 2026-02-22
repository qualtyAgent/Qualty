# DNS Migration: GitHub Pages → VPS

This documents the DNS record changes needed to move from the old setup
(frontend on GitHub Pages + backend on `api.qualty.io`) to the new setup
(everything on `qualty.io` via the VPS).

## Records to Delete

| Type  | Name | Content              | Reason                          |
|-------|------|----------------------|---------------------------------|
| A     | @    | 185.199.108.153      | GitHub Pages IP (no longer used)|
| A     | @    | 185.199.109.153      | GitHub Pages IP (no longer used)|
| A     | @    | 185.199.110.153      | GitHub Pages IP (no longer used)|
| A     | @    | 185.199.111.153      | GitHub Pages IP (no longer used)|
| CNAME | www  | qualtyagent.github.io| GitHub Pages (no longer used)   |
| A     | api  | ***REMOVED***         | Old subdomain approach          |

## Records to Add

| Type  | Name | Content        | TTL  | Notes                          |
|-------|------|----------------|------|--------------------------------|
| A     | @    | ***REMOVED***   | 3600 | Points qualty.io to VPS        |
| CNAME | www  | qualty.io      | 3600 | Optional: www → root domain    |

## Records to Keep (no changes)

- All **CAA** records (certificate authority authorizations)
- **TXT** `_phantom_portal_challenge` record

## Migration Steps

1. **Lower TTL** — Before changing records, edit the existing A records and set TTL to 300 (5 minutes). Wait for the old TTL (14400 = 4 hours) to expire so the low TTL propagates.
2. **Deploy the code** — Run `npm run deploy` locally to push both frontend and backend images to GHCR. SSH into the VPS and run `docker compose -f docker-compose.prod.yml up -d` to start the frontend container.
3. **Update DNS** — Delete the old records and add the new ones (see tables above).
4. **Verify** — Wait a few minutes for propagation, then check:
   - `curl -I https://qualty.io` → should return 200
   - `curl https://qualty.io/api/v1/health` → backend should respond
   - `curl -I https://qualty.io/docs` → should return 200 (SPA fallback)
5. **Raise TTL** — After confirming everything works, raise TTL back to 3600+.
