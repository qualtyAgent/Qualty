import { VerdictRow } from "./fetch-verdicts";

export type Bucket = "all_verified" | "partial_verified" | "larp" | "excluded";

/**
 * "Sticky" per-claim verdict: any historical `verified` wins; otherwise the
 * most recent non-null status; otherwise `no_verdict`. Mirrors the rule that
 * `ClaimService.findBestVerdicts` enforces in the production NestJS code.
 */
const bestStatusForClaim = (rowsForClaim: VerdictRow[]): string => {
  if (rowsForClaim.some((r) => r.status === "verified")) return "verified";
  // rows are pre-sorted by run_at DESC in the SQL
  for (const r of rowsForClaim) {
    if (r.status !== null) return r.status;
  }
  return "no_verdict";
};

/**
 * Buckets each token into one of four mutually-exclusive categories based on
 * the best verdict per claim. `excluded` covers tokens whose claims were only
 * `untestable` / `inconclusive` / `no_verdict` AND tokens that have zero claims
 * (extraction returned `no_claims`). Neither group plots.
 */
export const classify = (verdicts: VerdictRow[]): Map<string, Bucket> => {
  const byToken = new Map<string, Map<number, VerdictRow[]>>();
  for (const row of verdicts) {
    let claimMap = byToken.get(row.token_address);
    if (!claimMap) {
      claimMap = new Map();
      byToken.set(row.token_address, claimMap);
    }
    // Token with zero claims appears as a single LEFT-JOIN row with
    // claim_id=null. Ensure the token is in byToken (already true above) but
    // don't add a phantom claim — bucketFor treats empty as `excluded`.
    if (row.claim_id == null) continue;
    const list = claimMap.get(row.claim_id) ?? [];
    list.push(row);
    claimMap.set(row.claim_id, list);
  }

  const buckets = new Map<string, Bucket>();
  for (const [tokenAddress, claimMap] of byToken) {
    const bestPerClaim = [...claimMap.values()].map(bestStatusForClaim);
    buckets.set(tokenAddress, bucketFor(bestPerClaim));
  }
  return buckets;
};

const bucketFor = (bestPerClaim: string[]): Bucket => {
  if (bestPerClaim.length === 0) return "excluded";
  const verifiedCount = bestPerClaim.filter((s) => s === "verified").length;
  const larpCount = bestPerClaim.filter((s) => s === "larp").length;

  if (verifiedCount === bestPerClaim.length) return "all_verified";
  if (verifiedCount > 0) return "partial_verified";
  if (larpCount > 0) return "larp";
  return "excluded";
};

/** Helper for render — counts per bucket. */
export const summarize = (buckets: Map<string, Bucket>): Record<Bucket, number> => {
  const out: Record<Bucket, number> = {
    all_verified: 0,
    partial_verified: 0,
    larp: 0,
    excluded: 0,
  };
  for (const b of buckets.values()) out[b] += 1;
  return out;
};
