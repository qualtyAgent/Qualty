# Security Hardening — TODO

Forward-looking list of remaining work to close gaps in origin and abuse
protection. For what's already in place, see the "Already protecting us"
section at the bottom.

---

## 1. Authenticated Origin Pulls (~30–60 min)

Closes the "Cloudflare tenant bypass" attack: another Cloudflare customer
can set up their own domain on Cloudflare and point it at our origin IP.
Their traffic would reach our VPS with a Cloudflare source IP and pass UFW
(which trusts all Cloudflare ranges). AOP makes Traefik reject any TLS
connection that doesn't present Cloudflare's client certificate — only
Cloudflare's fleet has the private key.

### Steps

1. Cloudflare dashboard → **SSL/TLS → Origin Server → Authenticated Origin Pulls**
   → toggle **Global** on (uses Cloudflare's shared client cert — simplest).
2. Download the Cloudflare origin-pull CA cert:
   https://developers.cloudflare.com/ssl/static/authenticated_origin_pull_ca.pem
   Save it to `traefik/cloudflare-origin-pull-ca.pem` in the repo.
3. Mount into Traefik via `docker-compose.prod.yml`:
   ```yaml
   traefik:
     volumes:
       - ./traefik/cloudflare-origin-pull-ca.pem:/etc/traefik/certs/cf-aop-ca.pem:ro
   ```
4. Add a Traefik TLS options block (dynamic config):
   ```yaml
   tls:
     options:
       cloudflare-aop:
         clientAuth:
           caFiles:
             - /etc/traefik/certs/cf-aop-ca.pem
           clientAuthType: RequireAndVerifyClientCert
   ```
5. Apply the option to each router:
   `traefik.http.routers.<name>.tls.options=cloudflare-aop@file`
6. Restart Traefik.

### Verify

```bash
# Direct-to-IP should now fail TLS handshake (different signal from UFW timeout):
curl -k --max-time 5 -H 'Host: qualty.io' https://***REMOVED***/
# Expected: "SSL routines" / "sslv3 alert" / "no certificate" error

# Through Cloudflare should still work:
curl -I https://qualty.io/
# Expected: HTTP 200, server: cloudflare
```

### Rollback

Revert the Traefik TLS options changes and restart. Keep the Cloudflare
toggle off until Traefik is confirmed working with AOP enabled.

---

## 2. Cloudflare rate-limiting rule on the SSE pipeline (~10 min)

Free plan gives us **1 rate-limiting rule**, IP-only, fixed 10s window.
Best use is the expensive verification pipeline endpoint, which triggers
a Claude API call, SocialData tweets fetch, and a BullMQ queue job.

### Why at the edge, not in the app

The backend already has strong built-in abuse defenses for single-token
spam: the `pipeline:running:{address}` Valkey lock + full DB caching
mean repeat requests for the same token cost almost nothing. What's
*not* protected is someone spraying many different addresses. A
Cloudflare edge rule drops that traffic before it allocates any
backend resources. Doing it in the app would still consume bandwidth,
Traefik parsing, and a Valkey lookup per blocked request.

### Steps

1. Dashboard → **Security → Security rules → Rate limiting rules → Create rule**
2. Match:
   - `http.request.uri.path contains "/api/v1/verifications/"`
   - AND `http.request.method eq "POST"`
3. Counting: IP address, 10s window (free plan defaults, not editable).
4. Threshold: start at **10 requests / 10s → block for 60s**. Tune after
   observing real traffic in the Firewall Events dashboard.
5. Legitimate users scan one token at a time — they should never hit 10+
   POSTs in 10s.

### Consider also

`/api/v1/sprint/:address` (Qualty Sprinter) has the same shape and the
same cost profile. Free plan only gives one rule though — pick whichever
is more likely to be abused in practice, or match both in one rule with
a longer path pattern.

---

## Known gaps these fixes don't close

### Remaining abuse vectors after the two TODOs above

- **Spraying many different token addresses.** The rate-limiting rule
  above mitigates this at the IP level, but a distributed abuser (botnet,
  headless browser fleet) can rotate IPs and stay under the per-IP
  threshold. No per-user quota exists because there's no user identity —
  scans are anonymous. Would require introducing API keys or auth to fix
  properly. Defer until abuse is actually observed.
- **Report-image endpoint abuse.** Already rate-limited via
  `@nestjs/throttler` + `@UseGuards(ThrottlerGuard)`. If abuse patterns
  shift, tune the throttle config in the module.
- **Queue status polling.** `GET /api/v1/queue/jobs/:jobId` is cheap per
  request but polled aggressively by the frontend during active scans.
  Volume abuse possible but low impact (no external API cost, no DB
  writes). Monitor only.

### Other known gaps unrelated to the TODOs

- **Origin IPs are public** in certificate transparency logs (from
  pre-Cloudflare Let's Encrypt certs). Can't be undone. Mitigated by
  UFW + (once done) AOP.
- **SSH (port 22) open to all IPs.** Acceptable because it's key-auth
  only and password auth is disabled. Consider fail2ban if brute-force
  attempts start showing up in `auth.log`.
- **Secrets in `.env` files.** `DISCORD_WEBHOOK_URL`,
  `MONITOR_INTERNAL_SECRET`, `ANTHROPIC_API_KEY`, `SOCIALDATA_API_KEY`,
  and DB credentials live in plain text in the root `.env` on the VPS.
  No network-level defense — rotate any key that may have been exposed
  (e.g. if the VPS is ever compromised or a backup leaks).

---

## Already protecting us (reference)

- **Cloudflare proxy** on all DNS records (orange cloud) — origin IP
  never served to the public.
- **UFW + ufw-docker** — only Cloudflare IP ranges can reach Traefik
  on 80/443. Docker's iptables bypass is patched via the `DOCKER-USER`
  chain. See `/tmp/ufw-harden.sh` on the VPS — idempotent, safe to re-run
  if Cloudflare's IP list changes.
- **Cloudflare Free Managed Ruleset** — always active, blocks
  high-impact common exploits (cannot be disabled on free plans).
- **Bot Fight Mode** — on, issues challenges to known-bot patterns.
- **Block AI bots** — on, blocks categorized AI training crawlers.

---

## External references

- ufw-docker (community project): https://github.com/chaifeng/ufw-docker
- Cloudflare IP list: https://www.cloudflare.com/ips/
- Authenticated Origin Pulls docs:
  https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/
- Cloudflare origin-pull CA cert:
  https://developers.cloudflare.com/ssl/static/authenticated_origin_pull_ca.pem
- Rate limiting rules (free plan limits):
  https://developers.cloudflare.com/waf/rate-limiting-rules/
