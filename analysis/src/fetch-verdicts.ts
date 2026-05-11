import { Client } from "pg";

import { loadDbConn } from "./config";

export interface VerificationRow {
  verification_id: number;
  token_address: string;
  symbol: string | null;
  verification_started_at: Date;
}

export interface VerdictRow {
  token_address: string;
  /** Null when the token has no claims at all (extraction returned `no_claims`). */
  claim_id: number | null;
  /** Null when a claim has no verdict for a particular run, OR when claim_id is null. */
  status: string | null;
  run_at: Date;
}

const NOT_FAILED = `v.failed_at IS NULL`;

/**
 * Connects to prod via the local SSH tunnel using the larpscan-prod service
 * config. Throws a clear message if the tunnel is down — the script must NOT
 * try to start the tunnel itself.
 */
const connect = async (): Promise<Client> => {
  const conn = loadDbConn();
  const client = new Client({ ...conn, statement_timeout: 60_000 });
  try {
    await client.connect();
  } catch (err: unknown) {
    const code = (err as { code?: string } | null)?.code;
    const detail = err instanceof Error ? err.message : String(err);
    if (code === "ECONNREFUSED") {
      throw new Error(
        `Cannot reach Postgres at ${conn.host}:${conn.port}. ` +
          `The SSH tunnel is not running. Start it with:\n  npm run tunnel:db\n` +
          `(do NOT start it from inside this script).`,
      );
    }
    throw new Error(`Failed to connect to prod DB: ${detail}`);
  }
  return client;
};

/**
 * Returns the **earliest** non-failed verification for each **monitor-triggered**
 * token (`tokens.is_from_monitor = true`). One row per token.
 *
 * Why filtered:
 *  - The mcap_at_start constant ($15K) is meaningful only for monitor-trigger
 *    runs — those fire on the bonding curve at a known threshold. User-pasted
 *    scans can hit at any mcap and would corrupt the analysis.
 *  - Duplicate verifications of the same token (re-runs, retries) all anchor
 *    to the same earliest snapshot in render, so backfilling them again is
 *    wasted GeckoTerminal/pump.fun calls.
 */
export const fetchVerifications = async (): Promise<VerificationRow[]> => {
  const client = await connect();
  try {
    const result = await client.query<{
      verification_id: number;
      token_address: string;
      symbol: string | null;
      verification_started_at: Date;
    }>(`
      SELECT DISTINCT ON (v.token_address)
        v.id           AS verification_id,
        v.token_address,
        t.symbol,
        v.created_at   AS verification_started_at
      FROM verifications v
      JOIN tokens t ON t.address = v.token_address
      WHERE ${NOT_FAILED}
        AND t.is_from_monitor = true
      ORDER BY v.token_address, v.created_at ASC
    `);
    return result.rows;
  } finally {
    await client.end();
  }
};

/**
 * Returns (token, claim, status, run_at) for every non-failed verification of
 * monitor-triggered tokens. Same `is_from_monitor = true` filter as
 * `fetchVerifications` — keeps backfill and bucketing populations consistent.
 *
 * Uses LEFT JOIN claims so that tokens which were verified but had zero claims
 * (e.g. extraction returned `no_claims`) still appear with `claim_id = null,
 * status = null`. classify.ts treats those tokens as `excluded`.
 *
 * Claims that exist but weren't verified in a particular run appear as
 * `status: null` from the second LEFT JOIN.
 */
export const fetchVerdicts = async (): Promise<VerdictRow[]> => {
  const client = await connect();
  try {
    const result = await client.query<{
      token_address: string;
      claim_id: number | null;
      status: string | null;
      run_at: Date;
    }>(`
      SELECT
        v.token_address,
        c.id           AS claim_id,
        cv.status,
        v.created_at   AS run_at
      FROM verifications v
      JOIN tokens t ON t.address = v.token_address
      LEFT JOIN claims c ON c.token_address = v.token_address
      LEFT JOIN claim_verdicts cv
        ON cv.verification_id = v.id
       AND cv.claim_id        = c.id
      WHERE ${NOT_FAILED}
        AND t.is_from_monitor = true
      ORDER BY v.token_address, c.id NULLS FIRST, v.created_at DESC
    `);
    return result.rows;
  } finally {
    await client.end();
  }
};
