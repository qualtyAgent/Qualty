// ============================================
// wallet-recovery.ts — Crash recovery for orphaned ephemeral wallets
// ============================================
// When a scan creates a funded wallet, we persist its keypair to a JSON file
// on disk BEFORE the scan begins. If the server crashes mid-scan, the next
// startup reads this file and reclaims SOL from any orphaned wallets.
//
// This module provides four functions:
//   1. loadRecoveryEntries()       — Read recovery file (or return [])
//   2. persistSession(entry)       — Append an entry to the recovery file
//   3. removeSession(address)      — Remove an entry after successful reclaim
//   4. recoverOrphanedWallets()    — On startup: find + reclaim all orphaned wallets
//
// CRITICAL DIFFERENCE from learnings.ts:
// Wallet recovery involves real money (SOL). We use `write-file-atomic` for
// crash-safe writes — it writes to a temp file first, then atomically renames.
// If the process crashes mid-write, you get either the old file or the new file,
// never a corrupted half-written file. Learnings uses plain writeFileSync because
// losing a learning is annoying but not costly.

import { createKeyPairFromBytes, createSignerFromKeyPair, getBase58Encoder } from '@solana/kit';
// Import transaction building helpers from @solana/kit for the reclaim transfer
import {
  type Address,
  appendTransactionMessageInstruction,
  assertIsTransactionWithBlockhashLifetime,
  createTransactionMessage,
  lamports,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from '@solana/kit';
import { getTransferSolInstruction } from '@solana-program/system';
import { existsSync, mkdirSync, readFileSync } from 'fs';
import path from 'path';
import writeFileAtomic from 'write-file-atomic';

// Import wallet config: TX_FEE_LAMPORTS to decide if a wallet has reclaimable balance
import { TX_FEE_LAMPORTS } from './wallet-config';
// Import RPC singleton and the resilient send-and-confirm with fallback
import { getSolanaRpc, sendAndConfirmWithFallback } from './wallet-rpc';
// Import types: RecoveryEntry defines the shape of persisted wallet data
import type { RecoveryEntry } from './wallet-types';

// ============================================
// Recovery file path resolution
// ============================================
// Uses the same candidate-path pattern as LEARNINGS_FILE in config.ts.
// We check two possible locations:
//   1. <cwd>/data/wallet-recovery.json — when running from the backend/ dir
//   2. <cwd>/backend/data/wallet-recovery.json — when running from the repo root
// The first candidate whose parent directory exists wins.
// If neither exists, we default to the first candidate (and create the dir later).

const recoveryCandidates = [
  path.resolve(process.cwd(), 'data', 'wallet-recovery.json'),
  path.resolve(process.cwd(), 'backend', 'data', 'wallet-recovery.json'),
];

// Pick the first path whose parent directory (data/) already exists.
// If none exist yet, fall back to the first candidate — persistSession will
// create the directory when it first writes.
export const RECOVERY_FILE = recoveryCandidates.find((c) => existsSync(path.dirname(c))) ?? recoveryCandidates[0];

// Uniform timeout for recovery reclaim operations.
// Per locked decision (Phase 10): reduced from 30s to 15s, matching wallet.ts.
// The new sendAndConfirmWithFallback() handles WebSocket fallback internally.
const RECOVERY_OPERATION_TIMEOUT_MS = 15_000;

// ============================================
// loadRecoveryEntries — Read the recovery JSON file
// ============================================
// Returns the array of RecoveryEntry objects from the file, or an empty array
// if the file doesn't exist, is empty, or contains invalid JSON.
// This function NEVER throws — it's called during startup and must be safe.

/**
 * Loads all recovery entries from the recovery JSON file on disk.
 * Returns an empty array if the file doesn't exist, is empty, or is corrupted.
 *
 * This is the same defensive pattern used by loadLearnings() in learnings.ts:
 * - If the file doesn't exist yet → return []
 * - If the file exists but contains invalid JSON → log warning, return []
 * - If the file exists and is valid → parse and return the entries
 *
 * @returns Array of RecoveryEntry objects (may be empty)
 */
export function loadRecoveryEntries(): RecoveryEntry[] {
  try {
    // Check if the recovery file exists before trying to read it.
    // On a fresh install, this file won't exist until the first wallet session.
    if (!existsSync(RECOVERY_FILE)) {
      return [];
    }

    // Read the file contents as a UTF-8 string
    const raw = readFileSync(RECOVERY_FILE, 'utf-8');

    // Parse the JSON string into a JavaScript value
    const parsed = JSON.parse(raw);

    // Defensive: ensure parsed data is actually an array.
    // If someone manually edited the file to be an object or string, we handle it.
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    // If parsing fails (corrupted JSON, permission error, etc.), log and return empty.
    // We don't want a corrupted recovery file to crash the server on startup.
    console.warn(`[Wallet Recovery] Failed to load recovery file: ${err instanceof Error ? err.message : String(err)}`);
    return [];
  }
}

// ============================================
// persistSession — Write a new entry to the recovery file
// ============================================
// Called BEFORE the wallet is funded, so that if the process crashes during
// or after funding, we can recover the wallet on next startup.
// Uses write-file-atomic for crash-safe writes.

/**
 * Appends a new RecoveryEntry to the recovery file on disk.
 *
 * This is called BEFORE the scan starts, so the wallet's keypair is persisted
 * even if the server crashes during the scan. On next startup, the recovery
 * process will find this entry and attempt to reclaim the SOL.
 *
 * Uses write-file-atomic to ensure the write is atomic — the file is either
 * fully written or not written at all. No half-corrupted files.
 *
 * @param entry - The RecoveryEntry to persist (contains the secret key!)
 */
export function persistSession(entry: RecoveryEntry): void {
  // Load existing entries (may be empty on first use)
  const entries = loadRecoveryEntries();

  // Append the new entry
  entries.push(entry);

  // Ensure the parent directory exists (create it if needed).
  // This handles the first-ever write when the data/ directory doesn't exist yet.
  const dir = path.dirname(RECOVERY_FILE);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }

  // Write atomically using write-file-atomic.
  // This writes to a temporary file first, then renames (atomic on most filesystems).
  // If the process crashes mid-write, the original file is untouched.
  // .sync() blocks until the write completes — we need this to guarantee
  // persistence BEFORE we fund the wallet (the funding transaction follows immediately).
  writeFileAtomic.sync(RECOVERY_FILE, JSON.stringify(entries, null, 2));

  console.log(`[Wallet Recovery] Persisted session ${entry.sessionAddress} (scan: ${entry.scanId})`);
}

// ============================================
// removeSession — Remove an entry after successful reclaim
// ============================================
// Called after the wallet's SOL has been successfully reclaimed.
// The session is no longer orphaned, so we remove it from the recovery file.

/**
 * Removes a RecoveryEntry from the recovery file by session address.
 *
 * Called after a successful reclaim — the wallet's SOL has been returned
 * to the funder, so we no longer need to track it for recovery.
 *
 * @param sessionAddress - The base58 public key of the session wallet to remove
 */
export function removeSession(sessionAddress: string): void {
  // Load existing entries
  const entries = loadRecoveryEntries();

  // Filter out the entry matching the given session address.
  // Array.filter() creates a new array with only the entries that DON'T match.
  const remaining = entries.filter((e) => e.sessionAddress !== sessionAddress);

  // Ensure the parent directory exists (defensive — should already exist)
  const dir = path.dirname(RECOVERY_FILE);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }

  // Write the filtered entries back atomically
  writeFileAtomic.sync(RECOVERY_FILE, JSON.stringify(remaining, null, 2));

  console.log(`[Wallet Recovery] Removed session ${sessionAddress} from recovery file`);
}

// ============================================
// recoverOrphanedWallets — Startup recovery process
// ============================================
// Called once on server startup (from browser-lifecycle.service.ts).
// Finds all persisted wallet sessions, restores their keypairs, checks
// their balances, and reclaims any remaining SOL back to the funder.
//
// CRITICAL: This function wraps everything in try/catch — recovery failures
// must NEVER crash the server. Failed entries stay in the file for next startup.

/**
 * Recovers orphaned wallets on server startup.
 *
 * This is the safety net for the wallet system. If the server crashes mid-scan,
 * funded session wallets are left on-chain with SOL in them. This function:
 *   1. Reads the recovery file
 *   2. For each entry, restores the keypair from the persisted base58 secret key
 *   3. Checks the on-chain balance
 *   4. If balance > TX_FEE_LAMPORTS, reclaims the SOL back to the funder
 *   5. Removes successfully reclaimed entries from the recovery file
 *   6. Leaves failed entries for the next startup attempt
 *
 * This function NEVER throws — all errors are caught and logged.
 */
export async function recoverOrphanedWallets(): Promise<void> {
  try {
    // Step 1: Load recovery entries from disk
    const entries = loadRecoveryEntries();

    // If no entries, nothing to recover — this is the normal case
    if (entries.length === 0) {
      console.log('[Wallet Recovery] No orphaned wallets found');
      return;
    }

    console.log(`[Wallet Recovery] Found ${entries.length} orphaned wallet(s) — attempting recovery...`);

    // Step 2: Process each orphaned wallet entry
    for (const entry of entries) {
      try {
        console.log(
          `[Wallet Recovery] Found orphaned wallet: ${entry.sessionAddress} ` +
            `(scan: ${entry.scanId}, created: ${entry.createdAt})`,
        );

        // Step 2a: Restore the keypair from the base58-encoded secret key.
        // The recovery entry stores the full 64-byte keypair (32 private + 32 public)
        // as a base58 string. We decode it back to bytes, then create a KeyPairSigner.
        // This is the same pattern used by getFunderSigner() in wallet-config.ts.
        const keyBytes = new Uint8Array(getBase58Encoder().encode(entry.secretKeyBase58));
        const keyPair = await createKeyPairFromBytes(keyBytes);
        const signer = await createSignerFromKeyPair(keyPair);

        // Step 2b: Query the wallet's on-chain balance
        const rpc = getSolanaRpc();
        const { value: balance } = await rpc.getBalance(signer.address).send();

        console.log(
          `[Wallet Recovery] Wallet ${entry.sessionAddress} balance: ` +
            `${balance} lamports (${Number(balance) / 1_000_000_000} SOL)`,
        );

        // Step 2c: Check if there's enough balance to cover the reclaim transaction fee.
        // TX_FEE_LAMPORTS is 5000 lamports (~$0.001). If the balance is less than that,
        // the wallet is effectively empty — nothing to reclaim.
        const reclaimAmount = balance - TX_FEE_LAMPORTS;

        if (reclaimAmount <= 0n) {
          // Wallet is empty or too small to reclaim — just remove the entry
          console.log(
            `[Wallet Recovery] Wallet ${entry.sessionAddress} has insufficient balance to reclaim ` +
              `(${balance} lamports). Removing recovery entry.`,
          );
          removeSession(entry.sessionAddress);

          // Best-effort keypair zeroing — zero the decoded keyBytes directly.
          // The signer's CryptoKey is non-extractable (created by @solana/kit),
          // but we still have the raw bytes we decoded from the recovery file.
          keyBytes.fill(0);

          continue;
        }

        // Step 2d: Build and send the reclaim transaction.
        // This transfers (balance - txFee) from the orphaned wallet back to the funder.
        const { value: latestBlockhash } = await rpc.getLatestBlockhash().send();

        // Build the transfer instruction: orphaned wallet -> funder
        const transferInstruction = getTransferSolInstruction({
          amount: lamports(reclaimAmount),
          destination: entry.funderAddress as Address,
          source: signer,
        });

        // Compose the transaction using pipe() — same pattern as wallet.ts
        const transactionMessage = pipe(
          createTransactionMessage({ version: 0 }),
          (msg) => setTransactionMessageFeePayer(signer.address, msg),
          (msg) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, msg),
          (msg) => appendTransactionMessageInstruction(transferInstruction, msg),
        );

        // Sign the transaction with the restored keypair
        const signedTransaction = await signTransactionMessageWithSigners(transactionMessage);

        // Narrow the type to blockhash lifetime (same assertion as wallet.ts)
        assertIsTransactionWithBlockhashLifetime(signedTransaction);

        // Send and confirm with WebSocket + HTTP polling fallback.
        // sendAndConfirmWithFallback() handles:
        //   - Sending via HTTP (rpc.sendTransaction)
        //   - Racing WebSocket confirmation against HTTP polling
        //   - 15-second timeout with AbortController cleanup
        //   - Fallback logging if WebSocket is dead
        //
        // RPCL-02: 'processed' commitment for faster confirmation (~400ms vs ~2s).
        // Per locked decision (RPCL-04), recovery reclaim uses 'processed' for speed.
        // Recovery runs at startup when no user is waiting, but faster confirmation
        // means faster startup.
        await sendAndConfirmWithFallback(signedTransaction, {
          commitment: 'processed', // RPCL-02: processed commitment for faster confirmation
          timeoutMs: RECOVERY_OPERATION_TIMEOUT_MS,
        });

        console.log(
          `[Wallet Recovery] Reclaimed ${reclaimAmount} lamports from ${entry.sessionAddress} ` +
            `back to funder ${entry.funderAddress}`,
        );

        // Step 2e: Best-effort keypair zeroing — zero the decoded keyBytes directly.
        // Same approach as discardKeypair() but we use the already-decoded bytes
        // from the recovery file instead of trying to export from the signer.
        keyBytes.fill(0);

        // Step 2f: Remove the successfully recovered entry from the recovery file
        removeSession(entry.sessionAddress);
      } catch (err) {
        // Individual wallet recovery failed — leave the entry in the file
        // so it will be retried on the next server startup.
        // This could happen if the Solana network is down, Helius is unreachable,
        // or the transaction fails for any other reason.
        console.error(
          `[Wallet Recovery] Failed to reclaim ${entry.sessionAddress}: ` +
            `${err instanceof Error ? err.message : String(err)}. Will retry on next startup.`,
        );
      }
    }

    console.log('[Wallet Recovery] Recovery process complete');
  } catch (err) {
    // Top-level catch — recovery failures must NEVER crash the server.
    // If even loading the recovery file fails, we log and continue.
    console.error(`[Wallet Recovery] Recovery process error: ${err instanceof Error ? err.message : String(err)}`);
  }
}
