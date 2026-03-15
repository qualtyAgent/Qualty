# Manual Data Fixes

Run these SQL statements directly on prod DB after the enum migrations have been applied.

## 1. Fix pump.fun claim lanes

Claim 139 ("One-click coin launch tool") was extracted before the lanes prompt existed — defaulted to `["ui"]` but coin creation is an on-chain transaction.

Claim 140 ("Multi-token mobile trading app") lives on the native mobile app, not web.

Token: `pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn`

```sql
-- Claim 139: coin launch = wallet-transact
UPDATE "claims" SET "lanes" = '["wallet-transact", "wallet-connect", "ui"]' WHERE "id" = 139;

-- Claim 140: mobile app platform
UPDATE "claims" SET "platform" = 'mobile_app' WHERE "id" = 140;
```

## 2. Fix Solflare wallet claim platform

Claim 240 ("GhostWare integration in Solflare wallet") lives inside the Solflare wallet app, not on GhostWare's website. Requires `third_party_integration` enum value to exist first.

Token: `BBKPiLM9KjdJW7oQSKt99RVWcZdhF6sEHRKnwqeBGHST`

```sql
UPDATE "claims"
   SET "platform" = 'third_party_integration',
       "lanes" = '["ui", "external-platform"]'
 WHERE "id" = 240
   AND "claim" = 'GhostWare integration in Solflare wallet';
```
