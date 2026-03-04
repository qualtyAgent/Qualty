// ============================================
// wallet-types.ts — Type definitions for the wallet infrastructure module
// ============================================
// These interfaces define the data shapes used throughout the wallet lifecycle:
// generating ephemeral keypairs, funding them from the funder wallet, reclaiming
// SOL after scans, and recovering orphaned wallets after crashes.
//
// This file has NO runtime code — it only exports TypeScript interfaces.
// Other wallet files import these types to stay consistent.

// KeyPairSigner is the @solana/kit type for a keypair that can sign transactions.
// It wraps a CryptoKeyPair (Web Crypto Ed25519) and exposes the public address.
import type { KeyPairSigner } from '@solana/kit';

// ============================================
// WalletSession — An active ephemeral wallet in memory
// ============================================
// Created at the start of each scan. Lives only as long as the scan runs.
// Contains the signing key so we can sign funding/reclaim transactions.
// After the scan completes, the keypair is discarded (zeroed) and the session
// object is garbage collected.
export interface WalletSession {
  // The base58-encoded public key of this ephemeral wallet.
  // This is the Solana address that receives 0.1 SOL at scan start.
  // Example: "7cVfgArUFo5V6TprQPSAjaqME7xcSvWJ6MsMDWxkYKPm"
  sessionAddress: string;

  // The base58-encoded public key of the funder wallet.
  // Stored here so we know where to send SOL back during reclaim,
  // even if the funder env var changes between fund and reclaim.
  funderAddress: string;

  // The @solana/kit KeyPairSigner for this ephemeral wallet.
  // Contains both the private key (for signing) and public key.
  // This is the core crypto object — never serialize or log it.
  signer: KeyPairSigner;

  // ISO 8601 timestamp when this session was created.
  // Used for diagnostics and recovery file cleanup (stale detection).
  // Example: "2026-02-19T18:30:00.000Z"
  createdAt: string;

  // Correlation ID that ties this wallet to a specific scan run.
  // Matches the scanId/runId from the orchestrator, so wallet logs
  // can be cross-referenced with investigation logs.
  scanId: string;

  // The 32-byte Ed25519 private key seed for this ephemeral wallet.
  // Stored here because @solana/kit's createKeyPairSignerFromBytes() creates
  // the internal CryptoKeyPair with extractable=false, so we can't re-export
  // the private key later via crypto.subtle.exportKey(). Instead, we keep the
  // seed bytes from generation and use them for:
  //   - Recovery persistence (orchestrator encodes to base58 for JSON storage)
  //   - Browser injection (wallet-inject passes seed to the Phantom mock IIFE)
  //   - Keypair zeroing (discardKeypair fills the buffer with 0x00)
  // NEVER log or serialize this value directly.
  seedBytes: Uint8Array;

  // Whether SOL has been successfully transferred from the funder to this wallet.
  // Starts as false. Set to true after fundSessionWallet() succeeds.
  // If false after fund attempt, the scan proceeds without wallet capabilities.
  funded: boolean;

  // Set of SPL token mint addresses acquired during this scan via swap_tokens.
  // Populated by swapTokens.ts after each successful Jupiter swap.
  // Used by sellBackTokens() for program-agnostic token recovery (Fix #5):
  // instead of querying getTokenAccountsByOwner with a specific programId
  // (which only finds Token Program tokens), we iterate this set and query
  // each mint individually with { mint } filter — works for both Token Program
  // and Token-2022 tokens.
  acquiredMints: Set<string>;
}

// ============================================
// RecoveryEntry — Persisted to disk for crash recovery
// ============================================
// When a wallet session is funded, we write a RecoveryEntry to a JSON file
// on disk BEFORE any claims are verified. If the server crashes mid-scan,
// the recovery file lets us restore the keypair on restart and reclaim
// the remaining SOL back to the funder.
//
// SECURITY NOTE: This file contains the secret key (base58-encoded).
// It's necessary for recovery — we can't sign reclaim transactions without it.
// The risk is bounded: each wallet holds at most 0.1 SOL.
// The file is cleaned up as soon as reclaim succeeds.
export interface RecoveryEntry {
  // The base58-encoded public key of this ephemeral wallet.
  // Used as the unique identifier to match/remove entries.
  sessionAddress: string;

  // The base58-encoded public key of the funder wallet.
  // The reclaim destination — SOL goes back here.
  funderAddress: string;

  // Base58-encoded 64-byte keypair (32-byte private key + 32-byte public key).
  // This is the Phantom wallet export format. Needed to restore the KeyPairSigner
  // so we can sign the reclaim transaction after a crash.
  // NEVER log this value. NEVER expose it in API responses.
  secretKeyBase58: string;

  // ISO 8601 timestamp when the session was created.
  // Useful for identifying stale entries (e.g., sessions older than 1 hour
  // are almost certainly orphaned).
  createdAt: string;

  // Correlation ID linking this recovery entry to a specific scan.
  // Helps with debugging: "this orphaned wallet was from scan XYZ."
  scanId: string;
}

// ============================================
// BalanceSnapshot — Full on-chain balance at a point in time
// ============================================
// Captures SOL balance + all SPL token balances for the session wallet.
// Used by drain detection to compare "before" vs "after" and detect
// unauthorized outflows. Taken immediately after wallet funding (clean
// starting point) and again after each transaction-producing tool call.
export interface BalanceSnapshot {
  // SOL balance in lamports (1 SOL = 1,000,000,000 lamports).
  // Uses bigint because lamport values can be very precise and we want
  // to match the RPC response type exactly. Converted to number only
  // when building the DrainReport (for JSON serialization).
  solLamports: bigint;

  // Map of SPL token mint address -> raw token amount string (smallest unit).
  // Example: { "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v": "1000000" }
  // Uses string (not bigint) because different tokens have different decimals
  // and we only need to compare "was there a balance?" vs "is it gone now?".
  tokenBalances: Map<string, string>;

  // ISO 8601 timestamp when this snapshot was taken.
  // Used for logging and debugging — shows when the check happened.
  timestamp: string;
}

// ============================================
// DrainCheckResult — Output of checkForDrain()
// ============================================
// Binary result: either the wallet was drained or it wasn't.
// When drained, includes a full DrainReport with amounts and context.
export interface DrainCheckResult {
  // Whether an unauthorized balance decrease was detected.
  // true = the site drained the wallet beyond the tolerance buffer.
  // false = balance is within expected range (initial - approved spending - tolerance).
  drained: boolean;

  // Full drain report — only present when drained is true.
  // Contains starting/ending balances, drained amount, and triggering tool.
  report?: DrainReport;
}

// ============================================
// DrainReport — User-facing drain evidence
// ============================================
// Minimal per locked decision — contains just enough data to explain
// what happened and how much was lost. Attached to the VerificationResult
// so the frontend can display a drainer warning.
export interface DrainReport {
  // SOL balance in lamports right after wallet funding.
  // This is the "clean" starting point before any investigation activity.
  startingBalanceLamports: number;

  // SOL balance in lamports when drain was detected.
  // The difference between starting and ending (minus approved spending)
  // is the unauthorized outflow.
  endingBalanceLamports: number;

  // Unauthorized SOL outflow in lamports.
  // Calculated as: startingBalance - endingBalance - approvedSpending.
  // Only positive values trigger a drain alert (negative = balance grew, which is fine).
  amountDrainedLamports: number;

  // Whether any SPL tokens disappeared from the wallet.
  // true = a token that had a non-zero balance now has zero or is missing.
  // This catches token drains (e.g., site swaps away our acquired tokens).
  tokensDrained: boolean;

  // ISO 8601 timestamp of when the drain was detected.
  detectedAt: string;

  // Which tool call preceded the drain detection.
  // Example: "click", "connect_wallet", "run_javascript"
  // Helps identify which interaction caused the drain.
  triggeringTool: string;
}
