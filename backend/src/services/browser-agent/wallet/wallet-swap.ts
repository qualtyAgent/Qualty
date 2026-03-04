// ============================================
// wallet-swap.ts — Jupiter V6 swap infrastructure: quote, swap, sign, send
// ============================================
// Provides the core Jupiter V6 swap pipeline for the browser agent:
//
//   1. executeJupiterSwap() — Complete swap flow: quote -> build TX -> sign -> send
//   2. sellBackTokens()     — End-of-session helper: swap all SPL tokens back to SOL
//
// WHY THIS EXISTS:
//   The Investigator agent sometimes needs to acquire specific tokens to test
//   site features (staking, governance, token-gated content). Jupiter V6 is
//   Solana's leading DEX aggregator — it routes across all major AMMs to find
//   the best price. We call its REST API from Node.js (not the browser) per
//   locked decision, sign the resulting transaction with the session keypair
//   using @solana/kit, and broadcast via Helius RPC.
//
// FLOW:
//   1. GET /quote — Jupiter finds the best route and returns quote data
//   2. POST /swap — Jupiter builds a serialized transaction for the swap
//   3. Deserialize the base64 transaction using @solana/kit's decoder
//   4. Sign with the session wallet's CryptoKeyPair
//   5. Serialize to wire format and send via Helius RPC (sendTransaction)
//
// IMPORTANT:
//   - Uses @solana/kit (NOT @solana/web3.js) — the project does NOT use web3.js
//   - Jupiter returns V0 (versioned) transactions — getTransactionDecoder() handles both formats
//   - Sellback is best-effort: failures are logged but never thrown

import {
  address,
  getBase64EncodedWireTransaction,
  getTransactionDecoder,
  type Signature,
  signTransaction,
} from '@solana/kit';

// Import swap constants from the browser-agent config module
import { SWAP_MAX_PRIORITY_FEE_LAMPORTS, SWAP_SELLBACK_SLIPPAGE_BPS } from '../config';
// Import the Jupiter API key accessor from wallet config
import { getJupiterApiKey } from './wallet-config';
// Import the Solana RPC singleton for balance queries and transaction submission
import { getSolanaRpc } from './wallet-rpc';
// Import the WalletSession type for the session keypair
import type { WalletSession } from './wallet-types';

// ============================================
// Constants
// ============================================

// Wrapped SOL mint address — Jupiter requires this as inputMint when swapping FROM SOL.
// Native SOL is not an SPL token, so it must be "wrapped" into WSOL for DEX swaps.
// Jupiter handles the wrapping/unwrapping automatically in the swap transaction,
// but the quote endpoint needs this specific mint address.
export const SOL_MINT = 'So11111111111111111111111111111111111111112';

// Jupiter V6 Swap API base URL — the current production endpoint.
// Two sub-endpoints: /quote (GET) for price discovery, /swap (POST) for TX building.
// V6 is the current stable version; older versions (V4/V5) are deprecated.
const JUPITER_BASE_URL = 'https://api.jup.ag/swap/v1';

// The SPL Token Program address — used for getTokenAccountsByOwner() queries
// to find all SPL token accounts owned by the session wallet during sellback.
// This is the standard Token Program (not Token-2022).
const TOKEN_PROGRAM_ADDRESS = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

// ============================================
// Types
// ============================================

/**
 * Result of a Jupiter swap attempt.
 *
 * On success: `success: true`, `signature` contains the on-chain tx signature,
 * `inputAmount` and `outputAmount` are the raw amounts from the Jupiter quote.
 *
 * On failure: `success: false`, `error` describes what went wrong.
 * Callers should log the error and move on — per locked decision, failed swaps
 * are not retried with different parameters.
 */
export interface SwapResult {
  // Whether the swap transaction was successfully submitted to the network.
  // Note: "success" means the transaction was sent — it may still fail to confirm.
  // For our use case (small swaps, well-routed), this is almost always final.
  success: boolean;

  // The Solana transaction signature (base58 string).
  // Only present on success. Can be looked up on Solscan or Solana Explorer.
  signature?: string;

  // Raw input amount from the Jupiter quote (in smallest unit of the input token).
  // For SOL->Token swaps, this is in lamports (e.g., "5000000" = 0.005 SOL).
  inputAmount?: string;

  // Raw output amount from the Jupiter quote (in smallest unit of the output token).
  // The actual amount received may differ slightly due to slippage.
  outputAmount?: string;

  // Human-readable output amount with decimals applied (Fix #4).
  // Example: "1234.567890" for a 6-decimal token with raw amount "1234567890".
  // Only present when the output token's decimals could be resolved from the quote.
  // Falls back to raw units with a "(raw units, decimals unknown)" label when absent.
  outputHumanReadable?: string;

  // Human-readable error message on failure.
  // Examples: "No route found", "Quote failed: HTTP 429", "Simulation failed: ..."
  error?: string;
}

// ============================================
// fetchTokenDecimals — Resolve a mint's decimal places via RPC
// ============================================
// Queries getAccountInfo with 'jsonParsed' encoding on the output mint.
// Works for both Token Program and Token-2022 mints because the RPC
// parser handles both program types transparently.
// Returns undefined if the lookup fails (non-fatal — caller falls back to raw units).
async function fetchTokenDecimals(mintAddress: string): Promise<number | undefined> {
  try {
    const rpc = getSolanaRpc();
    const { value: accountInfo } = await rpc.getAccountInfo(address(mintAddress), { encoding: 'jsonParsed' }).send();

    // Extract decimals from the parsed mint data.
    // The parsed structure for a mint account is:
    //   { parsed: { info: { decimals: number, ... }, type: "mint" }, ... }
    const parsed = (accountInfo as any)?.data?.parsed;
    if (parsed?.type === 'mint' && typeof parsed?.info?.decimals === 'number') {
      return parsed.info.decimals;
    }
    return undefined;
  } catch {
    // Non-fatal — caller uses raw units with a disclaimer
    return undefined;
  }
}

// ============================================
// executeJupiterSwap — Core swap pipeline
// ============================================

/**
 * Executes a complete Jupiter V6 swap: quote -> build TX -> sign -> send.
 *
 * This is the core swap function called by the swap_tokens tool handler.
 * It performs the full pipeline synchronously (no intermediate delays) to
 * avoid quote staleness (Pitfall #1 from research: quotes expire in ~30s).
 *
 * STEPS:
 *   1. Fetch a quote from Jupiter's /quote endpoint (best route discovery)
 *   2. POST the quote to /swap to get a serialized transaction
 *   3. Deserialize the base64 transaction bytes
 *   4. Sign with the session wallet's CryptoKeyPair
 *   5. Serialize to wire format and send via Helius RPC
 *
 * ERROR HANDLING:
 *   - HTTP errors from Jupiter → return error SwapResult (don't throw)
 *   - No route found → return error SwapResult
 *   - Simulation failure → return error SwapResult
 *   - Any unexpected exception → caught by outer try/catch, return error SwapResult
 *
 * @param session - The active WalletSession with the signing keypair
 * @param inputMint - Solana mint address of the token to swap FROM (e.g., SOL_MINT for SOL)
 * @param outputMint - Solana mint address of the token to swap TO (the target token)
 * @param amountRaw - Amount to swap in the input token's smallest unit (e.g., lamports for SOL)
 * @param slippageBps - Maximum slippage tolerance in basis points (300 = 3%, 500 = 5%)
 * @returns SwapResult indicating success/failure with details
 */
export async function executeJupiterSwap(
  session: WalletSession,
  inputMint: string,
  outputMint: string,
  amountRaw: string,
  slippageBps: number,
): Promise<SwapResult> {
  try {
    // ---- Get the Jupiter API key ----
    // Throws if JUPITER_API_KEY env var is not set (fail-fast)
    const jupiterApiKey = getJupiterApiKey();

    // ============================================
    // Step 1: Fetch quote from Jupiter /quote endpoint
    // ============================================
    // The quote endpoint finds the best route across all Solana DEXes.
    // Parameters:
    //   - inputMint: token we're selling (SOL_MINT for SOL)
    //   - outputMint: token we're buying (the target token)
    //   - amount: how much of the input token (in smallest unit)
    //   - slippageBps: maximum price slippage we'll accept
    //   - restrictIntermediateTokens: true = safer routing (avoids obscure intermediaries)
    const quoteUrl =
      `${JUPITER_BASE_URL}/quote?` +
      `inputMint=${inputMint}` +
      `&outputMint=${outputMint}` +
      `&amount=${amountRaw}` +
      `&slippageBps=${slippageBps}` +
      `&restrictIntermediateTokens=true`;

    // Include the API key in the x-api-key header (required even for free tier)
    const quoteRes = await fetch(quoteUrl, {
      headers: { 'x-api-key': jupiterApiKey },
    });

    // Check for HTTP-level errors (rate limiting, server errors, etc.)
    if (!quoteRes.ok) {
      return { success: false, error: `Quote failed: HTTP ${quoteRes.status}` };
    }

    // Parse the quote response — contains route details, expected amounts, etc.

    const quoteData: any = await quoteRes.json();

    // Check if Jupiter found a valid route for this token pair.
    // No route means: no liquidity, token doesn't exist, or pair not tradeable.
    // Per locked decision: "On swap failure, skip and log it as evidence."
    if (!quoteData.routePlan || quoteData.routePlan.length === 0) {
      return { success: false, error: 'No route found for this token pair' };
    }

    // ============================================
    // Step 2: Build swap transaction via Jupiter /swap endpoint
    // ============================================
    // POST the quote data to /swap to get a fully-built, serialized transaction.
    // Jupiter constructs all the necessary instructions (WSOL wrap, DEX swap,
    // WSOL unwrap) and returns a base64-encoded transaction ready to sign.
    const swapRes = await fetch(`${JUPITER_BASE_URL}/swap`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': jupiterApiKey,
      },
      body: JSON.stringify({
        // The quote response from step 1 — contains the selected route
        quoteResponse: quoteData,

        // The session wallet's public key — Jupiter uses this as the swap signer
        // and fee payer in the transaction. This address must sign the TX.
        userPublicKey: session.signer.address,

        // Let Jupiter optimize the compute unit limit based on simulation.
        // This can lower the transaction fee slightly.
        dynamicComputeUnitLimit: true,

        // Let Jupiter adjust slippage dynamically based on the current market.
        // This helps land transactions even if the market moves during execution.
        dynamicSlippage: true,

        // Priority fee configuration — helps transactions land faster during congestion.
        // priorityLevelWithMaxLamports uses Jupiter's fee estimation with our max cap.
        // 'high' priority level = faster inclusion, capped at SWAP_MAX_PRIORITY_FEE_LAMPORTS.
        prioritizationFeeLamports: {
          priorityLevelWithMaxLamports: {
            maxLamports: SWAP_MAX_PRIORITY_FEE_LAMPORTS,
            priorityLevel: 'high',
          },
        },
      }),
    });

    // Check for HTTP errors from the swap endpoint
    if (!swapRes.ok) {
      return { success: false, error: `Swap TX build failed: HTTP ${swapRes.status}` };
    }

    // Parse the swap response — contains the serialized transaction

    const swapData: any = await swapRes.json();

    // Jupiter simulates the transaction before returning it. If simulation fails
    // (e.g., insufficient balance, invalid accounts), it returns a simulationError.
    if (swapData.simulationError) {
      return { success: false, error: `Simulation failed: ${swapData.simulationError}` };
    }

    // ============================================
    // Step 3: Deserialize the base64 transaction
    // ============================================
    // Jupiter returns the transaction as a base64-encoded string.
    // We need to:
    //   1. Decode base64 to raw bytes (Uint8Array)
    //   2. Deserialize the bytes into a Transaction object using @solana/kit
    //
    // getTransactionDecoder() handles both legacy and V0 (versioned) transactions
    // automatically — Jupiter uses V0, but the decoder detects the version.
    const txBytes = new Uint8Array(Buffer.from(swapData.swapTransaction, 'base64'));
    const decoder = getTransactionDecoder();
    const transaction = decoder.decode(txBytes);

    // ============================================
    // Step 4: Sign with the session wallet's keypair
    // ============================================
    // signTransaction() takes an array of CryptoKeyPairs and the deserialized transaction.
    // It finds which signature slots match each keypair's public key and fills them in.
    // We only pass the session wallet's keypair — Jupiter built the transaction with
    // the session wallet as the sole signer.
    const signed = await signTransaction([session.signer.keyPair], transaction);

    // ============================================
    // Step 5: Serialize to wire format and send via RPC
    // ============================================
    // getBase64EncodedWireTransaction() converts the signed transaction to the
    // base64 wire format that Solana RPC's sendTransaction() expects.
    // This is the final serialization step before network submission.
    const wireTransaction = getBase64EncodedWireTransaction(signed);

    // Send the transaction via Helius RPC.
    // sendTransaction() returns the transaction signature (base58 string).
    // We use base64 encoding because that's what we serialized to.
    // Note: We don't use sendAndConfirm() here because the transaction was
    // pre-built by Jupiter (not constructed with Kit's pipe() pattern).
    // The signature is returned immediately — the caller can use get_wallet_balance
    // to verify the tokens arrived.
    //
    // RPCL-01: skipPreflight skips the redundant RPC simulation round-trip (~200-500ms).
    // Jupiter pre-builds and simulates the swap transaction server-side (Step 2 above).
    // The RPC simulation is redundant — Jupiter already validated the transaction.
    const rpc = getSolanaRpc();
    const signature = await rpc.sendTransaction(wireTransaction, { encoding: 'base64', skipPreflight: true }).send();

    // Log the successful send for debugging and audit trail
    console.log(
      `[Wallet] Jupiter swap sent: ${inputMint.slice(0, 8)}... -> ${outputMint.slice(0, 8)}... ` +
        `| in=${quoteData.inAmount} out=${quoteData.outAmount} | sig=${signature}`,
    );

    // ============================================
    // Step 6: On-chain verification after processed send
    // ============================================
    // Per locked decision (RPCL-04): swaps use 'processed' for speed but verify
    // on-chain that the swap actually landed before using the result for claim verdicts.
    //
    // This is a lighter-weight check than full sendAndConfirmWithFallback() because
    // swaps use Jupiter's pre-built transaction (not our pipe() pattern). The signature
    // was already returned by sendTransaction — we just need to poll for its status.
    //
    // The polling loop runs for up to 5 seconds (5 iterations at 1-second intervals).
    // If polling times out, we still return success — the transaction was sent and the
    // existing verify_transaction tool handles deeper verification.
    const verifyStart = performance.now();
    let verified = false;

    for (let i = 0; i < 5; i++) {
      try {
        // Query the transaction's confirmation status from the Solana network.
        // getSignatureStatuses returns an array of status objects — one per signature.
        const { value: statuses } = await rpc.getSignatureStatuses([signature as string as Signature]).send();

        const status = statuses?.[0];

        if (status) {
          // Check for on-chain transaction error (e.g., insufficient balance, slippage exceeded).
          // If the swap failed on-chain, update the result to indicate failure.
          if (status.err) {
            console.warn(`[Wallet] Swap transaction failed on-chain: ${JSON.stringify(status.err)}`);

            return {
              success: false,
              signature: signature as string,
              inputAmount: quoteData.inAmount,
              outputAmount: quoteData.outAmount,
              error: `Swap transaction failed on-chain: ${JSON.stringify(status.err)}`,
            };
          }

          // Check if the transaction has reached at least 'processed' status.
          // 'processed', 'confirmed', or 'finalized' all satisfy our check.
          if (
            status.confirmationStatus === 'processed' ||
            status.confirmationStatus === 'confirmed' ||
            status.confirmationStatus === 'finalized'
          ) {
            verified = true;
            const verifyDurationMs = Math.round(performance.now() - verifyStart);
            console.log(
              `[Wallet] Swap verified on-chain in ${verifyDurationMs}ms (status: ${status.confirmationStatus})`,
            );
            break;
          }
        }
      } catch (pollErr: unknown) {
        // Polling errors are non-fatal — just log and continue to the next iteration.
        // Network hiccups during verification shouldn't fail the swap.
        console.warn(
          `[Wallet] Swap verification poll error: ${pollErr instanceof Error ? pollErr.message : String(pollErr)}`,
        );
      }

      // Wait 1 second before the next poll (unless this was the last iteration)
      if (i < 4) {
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }
    }

    // If polling timed out after 5 seconds, still return success.
    // The transaction was sent — the verify_transaction tool can handle deeper verification.
    if (!verified) {
      const verifyDurationMs = Math.round(performance.now() - verifyStart);
      console.log(`[Wallet] Swap verification timed out after ${verifyDurationMs}ms — returning success (tx was sent)`);
    }

    // ============================================
    // Step 7: Resolve human-readable output amount (Fix #4)
    // ============================================
    // Fetch the output token's decimal places from the mint account so we can
    // display "1234.56" instead of "1234560000" (raw units). Non-fatal — if the
    // lookup fails, the caller falls back to raw units with a disclaimer.
    let outputHumanReadable: string | undefined;
    if (quoteData.outAmount) {
      const decimals = await fetchTokenDecimals(outputMint);
      if (decimals !== undefined) {
        // Convert raw amount string to decimal: divide by 10^decimals.
        // Use string manipulation to avoid floating point precision loss:
        // pad the string with leading zeros if shorter than decimals, then
        // insert the decimal point at the right position.
        const raw = quoteData.outAmount as string;
        const padded = raw.padStart(decimals + 1, '0');
        const intPart = padded.slice(0, padded.length - decimals);
        const fracPart = padded.slice(padded.length - decimals);
        outputHumanReadable = `${intPart}.${fracPart}`;
      }
    }

    // Return success with all the details the caller needs
    return {
      success: true,
      signature: signature as string,
      inputAmount: quoteData.inAmount,
      outputAmount: quoteData.outAmount,
      outputHumanReadable,
    };
  } catch (err: any) {
    // ---- Catch-all for unexpected errors ----
    // Network failures, JSON parse errors, signing errors, RPC errors, etc.
    // Per locked decision: "On swap failure, skip and log it as evidence."
    console.error(`[Wallet] Jupiter swap error: ${err.message}`);
    return { success: false, error: `Unexpected swap error: ${err.message}` };
  }
}

// ============================================
// sellBackTokens — End-of-session token recovery
// ============================================

/**
 * Swaps all SPL tokens in the session wallet back to SOL in parallel.
 *
 * Called in the orchestrator's finally block, BEFORE reclaimSessionWallet().
 * This recovers value from any tokens the agent acquired during the investigation
 * (via swap_tokens tool calls). Without this, acquired tokens would be stranded
 * in the ephemeral wallet after it's discarded.
 *
 * BEHAVIOR:
 *   - Queries all SPL token accounts owned by the session wallet
 *   - Filters to accounts with non-zero balances
 *   - Fires ALL sellback swaps in parallel via Promise.allSettled
 *   - Cleanup time equals the SLOWEST single sellback (not the sum)
 *   - Promise.allSettled ensures a failed sellback for one token doesn't block others
 *   - Uses higher slippage (SWAP_SELLBACK_SLIPPAGE_BPS = 5%) because we want
 *     sellback to succeed even if the token has moved against us
 *   - BEST-EFFORT: Failures are logged per-token as warnings, never thrown
 *   - No retry on failed sellbacks — continue and move on
 *
 * Per locked decision: "Non-fatal on failure."
 * The value at risk is bounded by the swap floor (0.005 SOL per swap).
 *
 * @param session - The active WalletSession to sell tokens from
 */
export async function sellBackTokens(session: WalletSession): Promise<void> {
  console.log(`[Wallet] Attempting token sellback for session ${session.sessionAddress}...`);

  try {
    // ---- Query token accounts for acquired mints (Fix #5: program-agnostic) ----
    // Instead of querying with { programId } (which only finds Token Program tokens),
    // we iterate the acquiredMints set and query each with { mint } filter.
    // This works for BOTH Token Program and Token-2022 tokens because { mint }
    // searches across all token programs transparently.
    // If acquiredMints is empty (no swaps happened), fall back to the old
    // programId-based query for backwards compatibility.
    const rpc = getSolanaRpc();
    const tokensToSell: { mint: string; rawAmount: string }[] = [];

    if (session.acquiredMints && session.acquiredMints.size > 0) {
      // Query each acquired mint individually — program-agnostic
      for (const mint of session.acquiredMints) {
        try {
          const { value: accounts } = await rpc
            .getTokenAccountsByOwner(
              address(session.sessionAddress),
              { mint: address(mint) },
              { encoding: 'jsonParsed' },
            )
            .send();

          for (const acct of accounts) {
            const parsed = (acct as any).account?.data?.parsed;
            const rawAmount = parsed?.info?.tokenAmount?.amount as string | undefined;
            if (rawAmount && rawAmount !== '0') {
              tokensToSell.push({ mint, rawAmount });
            }
          }
        } catch (err: any) {
          // Per-mint query failure is non-fatal — skip this mint, try the rest
          console.warn(`[Wallet] Failed to query mint ${mint.slice(0, 8)}...: ${err.message}`);
        }
      }
    } else {
      // Fallback: no acquiredMints tracked — query all Token Program accounts
      const { value: tokenAccounts } = await rpc
        .getTokenAccountsByOwner(
          address(session.sessionAddress),
          { programId: address(TOKEN_PROGRAM_ADDRESS) },
          { encoding: 'jsonParsed' },
        )
        .send();

      if (tokenAccounts) {
        for (const acct of tokenAccounts) {
          const parsed = (acct as any).account?.data?.parsed;
          const mint = parsed?.info?.mint as string | undefined;
          const rawAmount = parsed?.info?.tokenAmount?.amount as string | undefined;
          if (mint && rawAmount && rawAmount !== '0') {
            tokensToSell.push({ mint, rawAmount });
          }
        }
      }
    }

    // Early return if no tokens have non-zero balances
    if (tokensToSell.length === 0) {
      console.log('[Wallet] No non-zero token balances to sell back');
      return;
    }

    console.log(`[Wallet] Selling back ${tokensToSell.length} token(s) in parallel...`);

    // ---- Fire all sellbacks in parallel via Promise.allSettled ----
    // allSettled waits for ALL to finish regardless of individual failures —
    // a failed sellback for one token doesn't block the others.
    // This makes cleanup time equal to the SLOWEST single sellback (not the sum).
    const results = await Promise.allSettled(
      tokensToSell.map(({ mint, rawAmount }) =>
        executeJupiterSwap(session, mint, SOL_MINT, rawAmount, SWAP_SELLBACK_SLIPPAGE_BPS),
      ),
    );

    // ---- Log results per-token (console only — cleanup is silent to users) ----
    // Per locked decision: individual lines per token to console (not SSE).
    results.forEach((settled, i) => {
      const { mint } = tokensToSell[i];
      const mintShort = mint.slice(0, 8);

      if (settled.status === 'fulfilled') {
        // The Promise resolved — check if the swap itself succeeded or failed
        if (settled.value.success) {
          console.log(
            `[Wallet] Sellback succeeded: ${mintShort}... ` +
              `${tokensToSell[i].rawAmount} tokens -> ` +
              `${settled.value.outputAmount} lamports SOL | sig=${settled.value.signature}`,
          );
        } else {
          // Swap completed but Jupiter returned an error (no route, simulation fail, etc.)
          console.warn(`[Wallet] Sellback failed: ${mintShort}... ${settled.value.error}`);
        }
      } else {
        // The Promise itself rejected — unexpected error (network, JSON parse, etc.)
        console.warn(`[Wallet] Sellback error: ${mintShort}... ${settled.reason?.message ?? String(settled.reason)}`);
      }
    });

    console.log('[Wallet] Parallel token sellback complete');
  } catch (err: any) {
    // Top-level error — failed to even query token accounts.
    // This could be an RPC connection issue. Log and return silently.
    // reclaimSessionWallet() will still recover any remaining SOL.
    console.warn(`[Wallet] Token sellback failed (RPC error): ${err.message}`);
  }
}
