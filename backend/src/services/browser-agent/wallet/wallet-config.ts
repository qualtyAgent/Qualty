// ============================================
// wallet-config.ts — Wallet constants, env var accessors, funder keypair restoration
// ============================================
// Central configuration for the wallet infrastructure module.
// All Solana-specific constants (funding amounts, fee values, retry settings)
// and environment variable reading live here. Other wallet files import from
// this module instead of reading process.env directly.
//
// Pattern: Follows the same style as config.ts in the browser-agent package —
// constants at the top, env var helpers below, cached singletons where needed.

import { createKeyPairFromBytes, createSignerFromKeyPair, getBase58Encoder, type KeyPairSigner } from '@solana/kit';

// ============================================
// Constants — Solana protocol values and operational settings
// ============================================
// These are hardcoded because they're either Solana protocol constants
// (TX_FEE_LAMPORTS) or locked user decisions (FUNDING_AMOUNT_LAMPORTS).
// They don't vary per environment — the same values apply everywhere.

// How much SOL to send from the funder to each ephemeral session wallet.
// 0.1 SOL = 100,000,000 lamports. This is a locked decision — it matches
// the spending cap in Phase 5 (drainer detection). Using bigint because
// Solana lamport values are u64 (too large for safe JS numbers).
export const FUNDING_AMOUNT_LAMPORTS = 100_000_000n;

// The base Solana transaction fee per signature.
// Every transaction requires at least one signature (the fee payer).
// 5000 lamports has been constant since Solana genesis.
// Used when calculating reclaim amount: balance - TX_FEE_LAMPORTS.
export const TX_FEE_LAMPORTS = 5000n;

// Soft warning threshold for the funder wallet balance.
// If the funder has less than 0.5 SOL, we log a warning but still
// attempt to fund. The actual transfer will fail if there's truly
// not enough SOL. This is a locked user decision.
export const FUNDER_LOW_BALANCE_THRESHOLD_LAMPORTS = 500_000_000n;

// Maximum number of retry attempts for the reclaim transaction.
// Reclaim can fail due to network issues, RPC rate limits, or
// temporary Solana congestion. We retry a few times before giving up
// and persisting the session to the recovery file.
export const RECLAIM_MAX_RETRIES = 3;

// Base delay (in milliseconds) for exponential backoff between reclaim retries.
// Actual delay = RECLAIM_BASE_DELAY_MS * 2^attempt.
// attempt 0: 2000ms, attempt 1: 4000ms, attempt 2: 8000ms.
export const RECLAIM_BASE_DELAY_MS = 2000;

// ============================================
// Session budget — configurable spending cap for safety enforcement
// ============================================
// Phase 5 (Transaction Safety) enforces a cumulative spending cap per session.
// The budget is the maximum total SOL that can be spent across ALL transactions
// in a single investigation scan. This prevents drainers from emptying the
// ephemeral wallet even if the safety checks are bypassed.
//
// The budget is injected into the browser IIFE via __WALLET_CONFIG__.sessionBudgetLamports
// so the pre-sign hook can enforce it without round-tripping to Node.js.
//
// Default: 0.1 SOL (100,000,000 lamports) — matches FUNDING_AMOUNT_LAMPORTS above.
// Override: Set SESSION_BUDGET_SOL in backend/.env (e.g., SESSION_BUDGET_SOL=0.05).

// Default session budget in SOL. Used when the env var is not set or invalid.
// 0.1 SOL is the same as the funding amount — the session can spend everything
// it receives (but no more, even if someone manually adds SOL to the ephemeral wallet).
const DEFAULT_SESSION_BUDGET_SOL = 0.1;

/**
 * Reads the SESSION_BUDGET_SOL environment variable and converts it to lamports.
 *
 * HOW IT WORKS:
 *   1. Reads SESSION_BUDGET_SOL from process.env (e.g., "0.05")
 *   2. Parses it as a floating-point number
 *   3. Falls back to DEFAULT_SESSION_BUDGET_SOL (0.1) if missing, empty, NaN, or <= 0
 *   4. Converts SOL to lamports: value * 1,000,000,000 (1 SOL = 10^9 lamports)
 *   5. Floors the result to get a whole number of lamports
 *
 * WHY REGULAR NUMBER (NOT BIGINT)?
 *   The browser IIFE operates with regular JavaScript numbers. BigInt is not
 *   JSON-serializable (JSON.stringify throws on BigInt values), and the IIFE
 *   receives the budget via JSON.parse(__WALLET_CONFIG__). The maximum budget
 *   value (0.1 SOL = 100,000,000 lamports) is well within Number.MAX_SAFE_INTEGER
 *   (9,007,199,254,740,991), so precision loss is not a concern.
 *
 *   This contrasts with FUNDING_AMOUNT_LAMPORTS (which uses BigInt) because
 *   that constant is used in Node.js-only Solana kit operations where bigint
 *   is required by the @solana/kit API.
 *
 * EXAMPLES:
 *   - SESSION_BUDGET_SOL not set  → 0.1 SOL → 100,000,000 lamports
 *   - SESSION_BUDGET_SOL=0.05     → 0.05 SOL → 50,000,000 lamports
 *   - SESSION_BUDGET_SOL=0        → falls back to 0.1 SOL (invalid: <= 0)
 *   - SESSION_BUDGET_SOL=abc      → falls back to 0.1 SOL (invalid: NaN)
 *
 * @returns The session budget in lamports as a regular JavaScript number
 */
export function getSessionBudgetLamports(): number {
  // Read the env var (may be undefined, empty string, or any string)
  const raw = process.env.SESSION_BUDGET_SOL;

  // Parse to float — parseFloat("") returns NaN, parseFloat(undefined) returns NaN
  const parsed = parseFloat(raw || '');

  // Use the parsed value if it's a valid positive number, otherwise fall back to default.
  // isNaN catches: undefined, empty string, "abc", etc.
  // <= 0 catches: "0", "-1", etc. — a zero or negative budget makes no sense.
  const solValue = isNaN(parsed) || parsed <= 0 ? DEFAULT_SESSION_BUDGET_SOL : parsed;

  // Convert SOL to lamports: 1 SOL = 1,000,000,000 lamports (10^9).
  // Math.floor ensures we get a whole number (no fractional lamports).
  return Math.floor(solValue * 1_000_000_000);
}

// ============================================
// Environment variable accessors
// ============================================
// These functions read environment variables and throw descriptive errors
// if they're missing or invalid. This centralizes env var access so other
// wallet files don't need to worry about missing values.

/**
 * Reads the JUPITER_API_KEY environment variable.
 * This is the API key for the Jupiter V6 Swap API, used in the `x-api-key`
 * header for both the `/quote` and `/swap` endpoints.
 *
 * Jupiter V6 requires an API key even on the free tier (60 requests/minute).
 * Without it, requests get rate-limited aggressively or rejected outright.
 *
 * You can get a free API key from the Jupiter developer portal.
 *
 * @throws Error if JUPITER_API_KEY is not set or is empty
 * @returns The Jupiter API key string
 */
export function getJupiterApiKey(): string {
  // Read the env var — may be undefined or empty string
  const key = process.env.JUPITER_API_KEY;

  // Fail fast with a clear message — don't let undefined propagate
  // to fetch() headers where it would silently become "undefined" string
  if (!key || key.trim() === '') {
    throw new Error(
      '[Wallet] JUPITER_API_KEY environment variable is not set. ' +
        'Get a free API key from the Jupiter developer portal and add it to backend/.env: ' +
        'JUPITER_API_KEY=your_api_key_here',
    );
  }

  return key;
}

/**
 * Reads the HELIUS_RPC_URL environment variable.
 * This is the HTTP endpoint for Solana RPC calls (balance queries,
 * transaction submission, blockhash fetching, etc.).
 *
 * Example value: "https://mainnet.helius-rpc.com/?api-key=YOUR_KEY"
 *
 * @throws Error if HELIUS_RPC_URL is not set or is empty
 * @returns The Helius RPC URL string
 */
export function getHeliusRpcUrl(): string {
  const url = process.env.HELIUS_RPC_URL;

  // Fail fast with a clear message — don't let undefined propagate
  if (!url || url.trim() === '') {
    throw new Error(
      '[Wallet] HELIUS_RPC_URL environment variable is not set. ' +
        'Get an API key from https://dashboard.helius.dev and add it to backend/.env: ' +
        'HELIUS_RPC_URL=https://mainnet.helius-rpc.com/?api-key=YOUR_KEY',
    );
  }

  return url;
}

/**
 * Derives the WebSocket (WSS) URL from the HTTP URL.
 * Helius uses the same endpoint for both HTTP and WebSocket — just swap
 * the protocol from https:// to wss://.
 *
 * The WebSocket connection is needed for transaction confirmation
 * (sendAndConfirmTransactionFactory subscribes to signature status updates).
 *
 * Example: "https://mainnet.helius-rpc.com/?api-key=KEY"
 *       -> "wss://mainnet.helius-rpc.com/?api-key=KEY"
 *
 * @returns The Helius WSS URL string
 */
export function getHeliusWssUrl(): string {
  // Start with the HTTP URL and replace the protocol prefix
  const httpUrl = getHeliusRpcUrl();

  // Replace https:// with wss:// (Helius convention)
  // Also handle http:// for local development / devnet endpoints
  return httpUrl.replace(/^https?:\/\//, 'wss://');
}

// ============================================
// Funder keypair restoration (cached singleton)
// ============================================
// The funder wallet's private key is provided as a base58-encoded string
// in the FUNDER_PRIVATE_KEY environment variable. We decode it once and
// cache the resulting KeyPairSigner so subsequent calls are instant.

// Module-level cache for the funder signer. null = not yet decoded.
// Once decoded, this holds the funder's KeyPairSigner for the lifetime
// of the process. We only need to decode the base58 string once.
let cachedFunderSigner: KeyPairSigner | null = null;

/**
 * Restores the funder wallet's KeyPairSigner from the FUNDER_PRIVATE_KEY env var.
 * The env var must contain a base58-encoded 64-byte keypair (32 bytes private key +
 * 32 bytes public key), which is the format exported by Phantom wallet.
 *
 * This function is async because @solana/kit's createKeyPairFromBytes uses
 * the Web Crypto API (which is async for Ed25519 key import).
 *
 * The result is cached in a module-level variable — the first call decodes
 * the base58 string and creates the signer, subsequent calls return instantly.
 *
 * @throws Error if FUNDER_PRIVATE_KEY is not set, empty, or wrong byte length
 * @returns The funder's KeyPairSigner (can sign transactions)
 */
export async function getFunderSigner(): Promise<KeyPairSigner> {
  // Return the cached signer if we've already decoded the key
  if (cachedFunderSigner) {
    return cachedFunderSigner;
  }

  // Read the base58-encoded private key from the environment
  const base58Key = process.env.FUNDER_PRIVATE_KEY;

  // Validate the env var exists and is non-empty
  if (!base58Key || base58Key.trim() === '') {
    throw new Error(
      '[Wallet] FUNDER_PRIVATE_KEY environment variable is not set. ' +
        'Export your funder wallet keypair as a base58 string and add it to backend/.env: ' +
        'FUNDER_PRIVATE_KEY=your_base58_encoded_64_byte_keypair',
    );
  }

  // Decode the base58 string into raw bytes.
  // getBase58Encoder().encode() converts a base58 TEXT string into a Uint8Array of bytes.
  // (The naming is confusing — "Encoder" here means "encode the base58 alphabet into bytes",
  // not "encode bytes into base58". This was verified during research — Open Question #2.)
  const keyBytes = getBase58Encoder().encode(base58Key.trim());

  // Validate the byte length.
  // A Solana keypair is exactly 64 bytes: 32 bytes private key + 32 bytes public key.
  // If the user provides only the 32-byte private key (less common format), this will catch it.
  if (keyBytes.length !== 64) {
    throw new Error(
      `[Wallet] FUNDER_PRIVATE_KEY has invalid byte length: ${keyBytes.length}. ` +
        'Expected 64 bytes (32 private + 32 public). ' +
        'Make sure you exported the FULL keypair from Phantom (not just the private key). ' +
        'The base58 string should decode to exactly 64 bytes.',
    );
  }

  // Restore the CryptoKeyPair from the raw bytes.
  // This uses the Web Crypto API internally to import the Ed25519 key pair.
  // The result is a CryptoKeyPair { privateKey: CryptoKey, publicKey: CryptoKey }.
  const keyPair = await createKeyPairFromBytes(keyBytes);

  // Wrap the CryptoKeyPair in a Signer — this adds the .address property
  // (base58-encoded public key) and the signTransaction method.
  const signer = await createSignerFromKeyPair(keyPair);

  // Cache the signer for future calls — no need to decode again
  cachedFunderSigner = signer;

  // Log the funder address (public key only — NEVER log the private key)
  console.log(`[Wallet] Funder wallet restored: ${signer.address}`);

  return signer;
}

// ============================================
// Startup validation — called once on server boot
// ============================================
// Validates the funder wallet configuration and logs its on-chain balance.
// This is the "fail fast" check: if the funder key is invalid or the RPC
// endpoint is unreachable, we want to know immediately (not mid-scan).

/**
 * Validates the funder wallet on server startup.
 *
 * This function is called by `browser-lifecycle.service.ts` during `onModuleInit`.
 * It performs the following checks:
 *   1. Verifies HELIUS_RPC_URL is set (throws if missing)
 *   2. Restores the funder KeyPairSigner from FUNDER_PRIVATE_KEY (throws if invalid)
 *   3. Queries the funder's on-chain balance via Helius RPC
 *   4. Logs the address and balance for visibility
 *   5. Warns if balance is below the low-balance threshold (0.5 SOL)
 *
 * If any step fails, the error propagates to the caller. The lifecycle service
 * decides whether to crash the server or continue without wallet support.
 *
 * @throws Error if HELIUS_RPC_URL is missing
 * @throws Error if FUNDER_PRIVATE_KEY is missing or invalid
 * @throws Error if the Solana RPC call fails (network issues)
 */
export async function validateFunderWallet(): Promise<void> {
  // Import getSolanaRpc lazily to avoid circular dependency issues.
  // wallet-rpc.ts imports from wallet-config.ts (getHeliusRpcUrl, getHeliusWssUrl),
  // so we can't import wallet-rpc.ts at the top of this file without creating a cycle.
  // Dynamic import breaks the cycle by deferring the resolution.
  const { getSolanaRpc } = await import('./wallet-rpc');

  // Step 1: Validate HELIUS_RPC_URL is set.
  // getHeliusRpcUrl() throws a descriptive error if the env var is missing.
  // We call it explicitly here (even though getSolanaRpc will call it too)
  // to provide a clear error message at startup.
  if (!process.env.HELIUS_RPC_URL) {
    throw new Error('HELIUS_RPC_URL environment variable is required for wallet infrastructure');
  }

  // Step 2: Restore the funder wallet from the env var.
  // getFunderSigner() validates the FUNDER_PRIVATE_KEY format (base58, 64 bytes)
  // and creates a KeyPairSigner. If the key is missing or invalid, it throws.
  const signer = await getFunderSigner();

  // Step 3: Query the funder's on-chain balance.
  // This also validates that the Helius RPC endpoint is reachable.
  const rpc = getSolanaRpc();
  const { value: balance } = await rpc.getBalance(signer.address).send();

  // Step 4: Convert lamports to SOL for human-readable logging.
  // 1 SOL = 1,000,000,000 lamports (10^9).
  const solBalance = Number(balance) / 1_000_000_000;

  console.log(`[Wallet] Funder wallet validated: ${signer.address}, balance: ${balance} lamports (${solBalance} SOL)`);

  // Step 5: Warn if balance is below the low-balance threshold.
  // FUNDER_LOW_BALANCE_THRESHOLD_LAMPORTS is 0.5 SOL (500,000,000 lamports).
  // This is a soft warning — the server still starts, but the operator knows
  // they should add more SOL to the funder wallet soon.
  if (balance < FUNDER_LOW_BALANCE_THRESHOLD_LAMPORTS) {
    console.warn(
      `[Wallet] WARNING: Funder balance below threshold ` +
        `(${solBalance} SOL < 0.5 SOL). Consider adding more SOL to the funder wallet.`,
    );
  }
}
