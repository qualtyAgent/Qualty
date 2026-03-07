// ============================================
// wallet.ts — Core wallet lifecycle: generate, fund, reclaim, discard
// ============================================
// This is the main wallet infrastructure module. It provides four functions
// that the orchestrator calls during a scan's lifecycle:
//
//   1. generateSessionWallet(scanId)  — Create a fresh Ed25519 keypair
//   2. fundSessionWallet(session)     — Transfer 0.1 SOL from funder to session wallet
//   3. reclaimSessionWallet(session)  — Transfer remaining SOL back to funder
//   4. discardKeypair(session)        — Zero the private key material (best-effort)
//
// The typical flow in the orchestrator:
//   const session = await generateSessionWallet(scanId);
//   const funded = await fundSessionWallet(session);
//   // ... run verification claims with the funded wallet ...
//   await reclaimSessionWallet(funded);
//   await discardKeypair(funded);
//
// Error handling: If funding fails, the scan proceeds without a wallet.
// If reclaim fails after retries, the session is persisted to a recovery file
// (handled by the caller). The functions throw on failure — the caller decides
// how to handle graceful degradation.

import {
  type Address,
  appendTransactionMessageInstruction,
  assertIsTransactionWithBlockhashLifetime,
  createKeyPairSignerFromBytes,
  createTransactionMessage,
  type KeyPairSigner,
  lamports,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from '@solana/kit';
import { getTransferSolInstruction } from '@solana-program/system';

// Wallet configuration: funding amount, tx fee, retry settings, funder signer
import {
  FUNDER_LOW_BALANCE_THRESHOLD_LAMPORTS,
  FUNDING_AMOUNT_LAMPORTS,
  getFunderSigner,
  RECLAIM_BASE_DELAY_MS,
  RECLAIM_MAX_RETRIES,
  TX_FEE_LAMPORTS,
} from './wallet-config';
// RPC singletons: Solana HTTP client and resilient send-and-confirm with fallback
import { getSolanaRpc, sendAndConfirmWithFallback } from './wallet-rpc';
// The WalletSession type that represents an active ephemeral wallet
import type { WalletSession } from './wallet-types';

// ============================================
// Constants
// ============================================

// Uniform timeout for all wallet operations (funding, reclaim).
// Per locked decision (Phase 10): reduced from 30s to 15s. The old 30-second timeout
// was overly generous — typical confirmation on mainnet is 0.4-2 seconds.
// With the new HTTP polling fallback in sendAndConfirmWithFallback(), we no longer
// need to account for WebSocket hangs, so 15 seconds is more than enough.
const WALLET_OPERATION_TIMEOUT_MS = 15_000;

// ============================================
// Internal helper: buildAndSendTransfer
// ============================================
// DRY helper used by both fundSessionWallet and reclaimSessionWallet.
// Builds a SOL transfer transaction using the Kit pipe() pattern,
// signs it, sends it, and waits for confirmation with a timeout.

/**
 * Builds, signs, sends, and confirms a SOL transfer transaction.
 *
 * This is the core transaction pipeline for both funding (funder -> session)
 * and reclaiming (session -> funder). The steps are:
 *   1. Get the latest blockhash (determines when the transaction expires)
 *   2. Build the transfer instruction (who sends, who receives, how much)
 *   3. Compose the transaction message using pipe() (fee payer, blockhash, instruction)
 *   4. Sign with all required signers (the source wallet)
 *   5. Send to the network and wait for confirmation
 *
 * The pipe() pattern is @solana/kit's functional approach to transaction building.
 * Instead of mutating a Transaction object, you compose functions that each add
 * one piece to the transaction message. It reads like a pipeline:
 *   create empty message -> set fee payer -> set blockhash -> add instruction
 *
 * @param source - The wallet sending SOL (must be a KeyPairSigner to sign the tx)
 * @param destination - The address receiving SOL (just needs the public key)
 * @param amountLamports - How many lamports to transfer (1 SOL = 1,000,000,000 lamports)
 * @param feePayer - Which address pays the transaction fee (usually the source)
 * @throws Error if the transaction fails to send, confirm, or times out
 */
async function buildAndSendTransfer(
  source: KeyPairSigner,
  destination: Address,
  amountLamports: bigint,
  feePayer: Address,
): Promise<void> {
  // Step 1: Get the latest blockhash from the network.
  // Every Solana transaction includes a recent blockhash — this serves as a
  // "transaction lifetime" mechanism. If the transaction isn't confirmed within
  // ~60 seconds (150 blocks), it expires and won't be processed.
  const rpc = getSolanaRpc();
  const { value: latestBlockhash } = await rpc.getLatestBlockhash().send();

  // Step 2: Build the transfer instruction.
  // getTransferSolInstruction() creates a SystemProgram.transfer instruction
  // with the correct account metadata (source must be a signer, destination
  // is just a public key). The lamports() wrapper ensures type safety for
  // the bigint amount.
  const transferInstruction = getTransferSolInstruction({
    amount: lamports(amountLamports),
    destination,
    source,
  });

  // Step 3: Compose the transaction message using pipe().
  // pipe() takes an initial value and passes it through a series of functions.
  // Each function adds one piece to the transaction message:
  //   - createTransactionMessage({ version: 0 }) — create a versioned message (v0)
  //   - setTransactionMessageFeePayer — who pays the ~5000 lamport fee
  //   - setTransactionMessageLifetimeUsingBlockhash — when the tx expires
  //   - appendTransactionMessageInstruction — the actual transfer instruction
  const transactionMessage = pipe(
    createTransactionMessage({ version: 0 }),
    (msg) => setTransactionMessageFeePayer(feePayer, msg),
    (msg) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, msg),
    (msg) => appendTransactionMessageInstruction(transferInstruction, msg),
  );

  // Step 4: Sign the transaction.
  // signTransactionMessageWithSigners() looks at the transaction message to find
  // which accounts need to sign (source and fee payer), then uses the KeyPairSigner's
  // signTransaction method. The source KeyPairSigner was passed to the transfer
  // instruction, so it's already registered as a signer.
  const signedTransaction = await signTransactionMessageWithSigners(transactionMessage);

  // Assert that the signed transaction has blockhash lifetime (not durable nonce).
  // We used setTransactionMessageLifetimeUsingBlockhash above, so this will always
  // pass. The assertion narrows the TypeScript type from TransactionWithLifetime
  // (union of blockhash | durable nonce) to TransactionWithBlockhashLifetime,
  // which is what sendAndConfirmTransactionFactory expects.
  assertIsTransactionWithBlockhashLifetime(signedTransaction);

  // Step 5: Send the transaction and wait for confirmation.
  // sendAndConfirmWithFallback() handles everything:
  //   - Sends via HTTP (rpc.sendTransaction)
  //   - Races WebSocket confirmation against HTTP polling
  //   - Enforces the 15-second timeout with AbortController cleanup
  //   - Logs fallback events if WebSocket is dead
  //
  // RPCL-02: 'processed' commitment for faster confirmation (~400ms vs ~2s for 'confirmed').
  // Per locked decision (RPCL-04), funding and reclaim use 'processed' commitment.
  // 'processed' means a single validator has processed the transaction.
  // For simple SOL transfers, this is safe — the degraded path handles failures.
  await sendAndConfirmWithFallback(signedTransaction, {
    commitment: 'processed', // RPCL-02: processed commitment for faster confirmation
    timeoutMs: WALLET_OPERATION_TIMEOUT_MS,
  });
}

// ============================================
// Exported functions: Wallet lifecycle
// ============================================

/**
 * Generates a fresh Ed25519 keypair for a new scan session.
 *
 * This creates a brand-new Solana wallet that exists only in memory.
 * The keypair is generated using the Web Crypto API (native, fast, cryptographically
 * secure). Each scan gets its own isolated wallet — if the wallet is compromised,
 * at most 0.1 SOL is at risk.
 *
 * The returned WalletSession has `funded: false` — call fundSessionWallet()
 * to transfer SOL into it.
 *
 * @param scanId - Correlation ID for logging (matches the orchestrator's run ID)
 * @returns A WalletSession with the fresh keypair, ready to be funded
 */
export async function generateSessionWallet(scanId: string): Promise<WalletSession> {
  // Generate an extractable Ed25519 keypair using the Web Crypto API directly.
  // We MUST use extractable=true because:
  //   1. wallet-inject.ts needs to export the 32-byte seed for browser-side signing
  //   2. orchestrator.ts needs to export the keypair for crash recovery persistence
  //   3. discardKeypair() needs to export and zero the private key bytes
  // Note: @solana/kit's generateKeyPairSigner() creates non-extractable keys,
  // so we generate manually and wrap with createKeyPairSignerFromBytes().
  const keyPair = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as {
    privateKey: CryptoKey;
    publicKey: CryptoKey;
  };

  // Export the 32-byte seed via PKCS8 format (Node.js doesn't support 'raw' for
  // Ed25519 private keys). PKCS8 for Ed25519 is 48 bytes: 16-byte ASN.1 header + 32-byte seed.
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey);
  const seed = new Uint8Array(pkcs8).slice(-32);

  // Export the 32-byte public key (raw format works for public keys)
  const pubRaw = await crypto.subtle.exportKey('raw', keyPair.publicKey);
  const pubBytes = new Uint8Array(pubRaw);

  // Combine into the 64-byte format (32 seed + 32 public) expected by @solana/kit.
  // createKeyPairSignerFromBytes() creates a KeyPairSigner — but NOTE: it internally
  // re-creates the CryptoKeyPair with extractable=false, so we CANNOT re-export
  // the private key later. That's why we store `seed` in the WalletSession.
  const fullBytes = new Uint8Array(64);
  fullBytes.set(seed, 0);
  fullBytes.set(pubBytes, 32);
  const signer = await createKeyPairSignerFromBytes(fullBytes);

  // Get the funder address to store in the session.
  // This ensures we always know where to reclaim SOL to, even if the
  // FUNDER_PRIVATE_KEY env var changes between fund and reclaim.
  const funderSigner = await getFunderSigner();

  // Build the WalletSession object — starts as unfunded.
  // seedBytes is stored so downstream consumers (orchestrator recovery persistence,
  // wallet-inject browser injection, discardKeypair zeroing) can access the raw
  // private key seed without needing to re-export from the CryptoKey.
  const session: WalletSession = {
    sessionAddress: signer.address,
    funderAddress: funderSigner.address,
    signer,
    seedBytes: seed,
    createdAt: new Date().toISOString(),
    scanId,
    funded: false,
    acquiredMints: new Set(),
  };

  console.log(`[Wallet] Generated session wallet: ${session.sessionAddress} for scan ${scanId}`);

  return session;
}

/**
 * Funds the session wallet with SOL from the funder wallet.
 *
 * Transfers FUNDING_AMOUNT_LAMPORTS (0.1 SOL) from the funder wallet to the
 * session wallet. Before transferring, checks the funder's balance and logs
 * a warning if it's below the threshold (but still attempts the transfer).
 *
 * After the transfer confirms, verifies the session wallet received the funds
 * by querying its balance.
 *
 * If ANY step fails, the error is thrown — the caller (orchestrator) catches it
 * and proceeds without a wallet (graceful degradation).
 *
 * @param session - The unfunded WalletSession from generateSessionWallet()
 * @returns The same session with `funded: true`
 * @throws Error if the funder has insufficient balance, or the transfer fails
 */
export async function fundSessionWallet(session: WalletSession): Promise<WalletSession> {
  console.log(`[Wallet] Funding session wallet ${session.sessionAddress} with ${FUNDING_AMOUNT_LAMPORTS} lamports...`);

  // Step 1: Get the funder signer (cached after first call)
  const funderSigner = await getFunderSigner();

  // Step 2: Check the funder's current balance.
  // This is a soft check — we log a warning if balance is low but still try.
  // The actual transfer will fail with an "insufficient funds" error if there
  // truly isn't enough SOL.
  const rpc = getSolanaRpc();
  const { value: funderBalance } = await rpc.getBalance(funderSigner.address).send();

  // Log the funder balance for visibility
  console.log(`[Wallet] Funder balance: ${funderBalance} lamports (${Number(funderBalance) / 1_000_000_000} SOL)`);

  // Step 3: Check if funder balance is below the warning threshold.
  // FUNDER_LOW_BALANCE_THRESHOLD_LAMPORTS is 0.5 SOL (500,000,000 lamports).
  // This is a soft guard — we warn but don't block.
  if (funderBalance < FUNDER_LOW_BALANCE_THRESHOLD_LAMPORTS) {
    console.warn(
      `[Wallet] WARNING: Funder balance low (${funderBalance} lamports, ` +
        `threshold: ${FUNDER_LOW_BALANCE_THRESHOLD_LAMPORTS}). Consider adding more SOL.`,
    );
  }

  // Step 4: Build and send the transfer transaction.
  // funder -> session wallet, 0.1 SOL, funder pays the tx fee.
  await buildAndSendTransfer(
    funderSigner, // source: the funder wallet (sends SOL)
    session.signer.address, // destination: the session wallet (receives SOL)
    FUNDING_AMOUNT_LAMPORTS, // amount: 0.1 SOL in lamports
    funderSigner.address, // feePayer: funder pays the ~5000 lamport fee
  );

  // Step 5: Verify the session wallet received the funds.
  // This is a sanity check — the transaction was confirmed, so the balance
  // should reflect the transfer. We log it for visibility.
  const { value: sessionBalance } = await rpc.getBalance(session.signer.address).send();
  console.log(
    `[Wallet] Session wallet funded: ${sessionBalance} lamports ` +
      `(${Number(sessionBalance) / 1_000_000_000} SOL) at ${session.sessionAddress}`,
  );

  // Step 6: Return the session with funded flag set to true
  return { ...session, funded: true };
}

/**
 * Reclaims remaining SOL from the session wallet back to the funder.
 *
 * After a scan completes, there may be unspent SOL in the session wallet
 * (usually most of the 0.1 SOL minus any on-chain transaction fees).
 * This function transfers the balance minus the transaction fee back to
 * the funder wallet.
 *
 * Implements retry logic with exponential backoff — network issues are common
 * with Solana RPC. After RECLAIM_MAX_RETRIES failures, the error is thrown
 * so the caller can persist the session to the recovery file.
 *
 * @param session - The funded WalletSession to reclaim from
 * @throws Error if all reclaim attempts fail (caller should persist for recovery)
 */
export async function reclaimSessionWallet(session: WalletSession): Promise<void> {
  console.log(`[Wallet] Reclaiming SOL from session wallet ${session.sessionAddress}...`);

  // Get the funder signer — we need the address as the reclaim destination
  const funderSigner = await getFunderSigner();

  // Step 1: Check the session wallet's current balance.
  const rpc = getSolanaRpc();
  const { value: sessionBalance } = await rpc.getBalance(session.signer.address).send();

  console.log(`[Wallet] Session wallet balance: ${sessionBalance} lamports`);

  // Step 2: Calculate the reclaim amount.
  // We need to subtract the transaction fee because the session wallet is paying
  // the fee for the reclaim transaction. A simple SOL transfer costs 5000 lamports
  // (one signature). If the balance is too small to cover the fee, skip reclaim.
  const reclaimAmount = sessionBalance - TX_FEE_LAMPORTS;

  if (reclaimAmount <= 0n) {
    // Nothing to reclaim — the wallet was either drained during the scan
    // or the balance is too small to cover the transaction fee.
    console.log(
      `[Wallet] Nothing to reclaim from ${session.sessionAddress} ` +
        `(balance: ${sessionBalance} lamports, tx fee: ${TX_FEE_LAMPORTS} lamports)`,
    );
    return;
  }

  // Step 3: Attempt the reclaim transfer with retry logic.
  // Network issues, RPC rate limits, or temporary Solana congestion can cause
  // failures. We retry with exponential backoff before giving up.
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < RECLAIM_MAX_RETRIES; attempt++) {
    try {
      // Build and send: session wallet -> funder, reclaimAmount lamports.
      // The session wallet is both the source and the fee payer.
      await buildAndSendTransfer(
        session.signer, // source: the session wallet (sends SOL back)
        funderSigner.address, // destination: the funder wallet (receives SOL)
        reclaimAmount, // amount: balance minus tx fee
        session.signer.address as Address, // feePayer: session wallet pays the fee
      );

      // Success! Log the reclaimed amount and return.
      console.log(
        `[Wallet] Reclaimed ${reclaimAmount} lamports from ${session.sessionAddress} to funder ` +
          `(attempt ${attempt + 1}/${RECLAIM_MAX_RETRIES})`,
      );
      return;
    } catch (error) {
      // Store the error for potential re-throw after all retries fail
      lastError = error instanceof Error ? error : new Error(String(error));

      console.warn(
        `[Wallet] Reclaim attempt ${attempt + 1}/${RECLAIM_MAX_RETRIES} failed for ` +
          `${session.sessionAddress}: ${lastError.message}`,
      );

      // If this wasn't the last attempt, wait before retrying.
      // Exponential backoff: 2000ms, 4000ms, 8000ms, etc.
      if (attempt < RECLAIM_MAX_RETRIES - 1) {
        const delay = RECLAIM_BASE_DELAY_MS * Math.pow(2, attempt);
        console.log(`[Wallet] Waiting ${delay}ms before retry...`);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  // All retries exhausted — throw the last error so the caller can persist
  // the session to the recovery file for manual recovery later.
  throw new Error(
    `[Wallet] All ${RECLAIM_MAX_RETRIES} reclaim attempts failed for ${session.sessionAddress}. ` +
      `Last error: ${lastError?.message}. Session should be persisted for recovery.`,
  );
}

/**
 * Discards the session wallet's private key material (best-effort memory zeroing).
 *
 * JavaScript doesn't provide direct memory management, so we can't guarantee
 * that key material is fully erased from RAM. However, we do our best:
 *
 * 1. Export the raw private key bytes via Web Crypto's exportKey()
 * 2. Zero the exported ArrayBuffer (overwrite with 0x00 bytes)
 * 3. The CryptoKey objects themselves are managed by the garbage collector
 *
 * If exportKey() fails (e.g., the key was created as non-extractable), that's
 * actually MORE secure — it means the raw key bytes never existed outside the
 * Web Crypto internals, and only the Web Crypto API can access them.
 *
 * The REAL security boundary is the 0.1 SOL cap per wallet. Even if key material
 * lingers in memory briefly, the maximum loss is 0.1 SOL.
 *
 * @param session - The WalletSession whose keypair should be discarded
 */
export async function discardKeypair(session: WalletSession): Promise<void> {
  try {
    // Zero the stored seed bytes (32-byte Ed25519 private key seed).
    // session.seedBytes is the Uint8Array we saved during generateSessionWallet().
    // Filling it with 0 overwrites the actual memory backing — the raw private
    // key seed is now gone. The CryptoKey inside the signer is non-extractable
    // (@solana/kit creates keys with extractable=false), so it can only be used
    // via crypto.subtle.sign() — the raw bytes never leak from Web Crypto internals.
    session.seedBytes.fill(0);

    console.log(`[Wallet] Keypair discarded for session ${session.sessionAddress}`);
  } catch {
    // exportKey() may fail if the key is non-extractable. That's actually
    // MORE secure — the raw key material never existed in accessible memory.
    // The CryptoKey object is opaque and managed by the Web Crypto internals.
    //
    // We silently catch this because it's not an error condition — it's the
    // best possible outcome from a security perspective.
    console.log(
      `[Wallet] Keypair for ${session.sessionAddress} could not be exported for zeroing ` +
        `(non-extractable key — this is secure)`,
    );
  }

  // NOTE: Full memory zeroing is best-effort in JavaScript.
  // The Web Crypto spec states: "conforming user agents are not required to
  // zeroize key material." The CryptoKey objects will be garbage collected
  // when all references are dropped. The caller should null their reference
  // to the WalletSession object after this call.
  //
  // The 0.1 SOL cap per wallet is the real security boundary — not memory zeroing.
}
