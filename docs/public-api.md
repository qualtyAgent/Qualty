# Public API Integration Guide

Qualty exposes a read-only public API for retrieving cached scan results. This API **never triggers new scans** — it only returns data that already exists in the database. If a token hasn't been scanned yet, the API returns a 404.

## Base URL

```
https://qualty.io/api/v1
```

## Authentication

None required. The API is fully public.

## Rate Limiting

**30 requests per minute** per IP address. Exceeding this limit returns `429 Too Many Requests`.

---

## Endpoints

### Get Token Scan Results

```
GET /public/tokens/:address
```

Returns cached full scan and quick scan results for a Solana token.

#### Path Parameters

| Parameter | Type   | Description                           |
| --------- | ------ | ------------------------------------- |
| `address` | string | Solana token contract address (mint). |

#### Response Codes

| Code | Description                                  |
| ---- | -------------------------------------------- |
| 200  | Token found — returns scan results.          |
| 404  | Token has never been scanned through Qualty. |
| 429  | Rate limit exceeded (30 req/min).            |

---

## Response Shape

```jsonc
{
  // Token identity
  "address": "7akWM6p1RjNELPkRyypr1wzGrrinqsbqdfNP2Zytpump",
  "symbol": "QUALTY",
  "image": "https://dd.dexscreener.com/ds-data/tokens/solana/7akW.png", // or null

  // Full scan: claims extracted by AI + verified by browser agent
  "fullScanResult": {
    "status": "completed",   // "completed" | "pending" | "not_verified"
    "claims": [
      {
        "claim": "Live trading via Jupiter integration",
        "status": "verified", // ClaimStatus | "pending"
        "evidence": "Swap widget loaded and returned a quote for SOL→QUALTY"  // or null
      }
    ]
  },

  // Quick scan: website crawl for CA presence + social link consistency
  "quickScanResult": {
    "status": "completed",   // "completed" | "not_scanned"
    "caStatus": "match",     // SprintCheckStatus | null
    "socialsStatus": "match", // SprintCheckStatus | null
    "siteUnreachable": false // boolean | null
  }
}
```

---

## Field Reference

### Top Level

| Field             | Type                       | Description                                                          |
| ----------------- | -------------------------- | -------------------------------------------------------------------- |
| `address`         | `string`                   | Solana token mint address.                                           |
| `symbol`          | `string`                   | Token ticker symbol (e.g. `"QUALTY"`).                               |
| `image`           | `string \| null`           | Token image URL from DexScreener or pump.fun. `null` if unavailable. |
| `fullScanResult`  | `PublicApiFullScanResult`  | AI claim extraction + browser verification results.                  |
| `quickScanResult` | `PublicApiQuickScanResult` | Website crawl results for CA and social link checks.                 |

### `fullScanResult`

| Field    | Type                      | Description                                           |
| -------- | ------------------------- | ----------------------------------------------------- |
| `status` | `string`                  | One of `"completed"`, `"pending"`, `"not_verified"`.  |
| `claims` | `PublicApiClaimVerdict[]` | Array of claim verdicts. Empty when `"not_verified"`. |

**Status values:**

| Status           | Meaning                                                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `"completed"`    | All claims have been verified by the browser agent. Verdicts are final.                                                              |
| `"pending"`      | Claims have been extracted by AI, but browser verification is still in progress or queued. Each claim will have `status: "pending"`. |
| `"not_verified"` | No scan has ever been run for this token. `claims` will be an empty array.                                                           |

### `fullScanResult.claims[]` (Claim Verdict)

| Field      | Type                       | Description                                                   |
| ---------- | -------------------------- | ------------------------------------------------------------- |
| `claim`    | `string`                   | Short label describing the claim (e.g. `"Jupiter swap"`).     |
| `status`   | `ClaimStatus \| "pending"` | Verdict status. `"pending"` if verification hasn't run yet.   |
| `evidence` | `string \| null`           | Text explanation supporting the verdict. `null` when pending. |

**`ClaimStatus` values:**

| Status                   | Meaning                                                            |
| ------------------------ | ------------------------------------------------------------------ |
| `"verified"`             | The claim was confirmed true by the browser agent.                 |
| `"larp"`                 | The claim was confirmed false or misleading.                       |
| `"broken"`               | The claimed feature exists but doesn't work properly.              |
| `"untestable"`           | Couldn't verify due to missing prerequisites (e.g. auth required). |
| `"site_not_functioning"` | The website was down or unresponsive during verification.          |
| `"inconclusive"`         | Insufficient evidence to determine the claim's validity.           |

### `quickScanResult`

| Field             | Type                        | Description                                                                                            |
| ----------------- | --------------------------- | ------------------------------------------------------------------------------------------------------ |
| `status`          | `string`                    | One of `"completed"`, `"not_scanned"`.                                                                 |
| `caStatus`        | `SprintCheckStatus \| null` | Contract address presence check result. `null` when not scanned.                                       |
| `socialsStatus`   | `SprintCheckStatus \| null` | Twitter/X link consistency check result. `null` when not scanned.                                      |
| `siteUnreachable` | `boolean \| null`           | Whether the website was unreachable (DNS failure, timeout, Cloudflare block). `null` when not scanned. |

**`SprintCheckStatus` values:**

| Status        | Meaning                                                                 |
| ------------- | ----------------------------------------------------------------------- |
| `"match"`     | The expected value was found on the website and matches token metadata. |
| `"mismatch"`  | A value was found but it differs from the token metadata.               |
| `"not_found"` | The expected value was not found on any crawled page.                   |

---

## Integration Examples

### Fetch scan results (JavaScript)

```js
const address = "7akWM6p1RjNELPkRyypr1wzGrrinqsbqdfNP2Zytpump";
const res = await fetch(`https://qualty.io/api/v1/public/tokens/${address}`);

if (res.status === 404) {
  console.log("Token hasn't been scanned yet");
} else {
  const data = await res.json();
  console.log(data.fullScanResult.status);  // "completed" | "pending" | "not_verified"
  console.log(data.quickScanResult.caStatus); // "match" | "mismatch" | "not_found" | null
}
```

### Check if a token is a larp (JavaScript)

```js
const isLarp = (data) => {
  if (data.fullScanResult.status !== "completed") return null; // unknown

  return data.fullScanResult.claims.some((c) => c.status === "larp");
};
```

### Quick safety check using quick scan only

```js
const isQuickScanSafe = (data) => {
  const qs = data.quickScanResult;
  if (qs.status !== "completed") return null; // no data

  return qs.caStatus === "match" && qs.socialsStatus === "match" && !qs.siteUnreachable;
};
```

---

## Important Notes

- **Read-only.** This API only returns cached data. To trigger a new scan, use the Qualty web app.
- **No cache TTL.** Cached results never expire. If the token's project updates their site, stale data will remain until someone triggers a re-scan through the web app.
- **Solana only.** All addresses are treated as Solana token mint addresses.
- **`fullScanResult` and `quickScanResult` are independent.** A token can have a completed quick scan but no full scan, or vice versa. Always check each section's `status` field before reading its data.
- **`null` means "no data."** Any field that can be `null` means that piece of information hasn't been collected yet. Don't treat `null` as a negative signal.
- **Claim count varies.** The number of claims depends on what the AI extracted from the token's Twitter/X account. It can range from 0 (if the account had no verifiable claims) to a maximum of 3.
