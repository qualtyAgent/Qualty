// ============================================
// wallet-rpc.ts — Solana RPC singletons + resilient send-and-confirm
// ============================================
// Provides cached, lazily-initialized connections to the Solana network
// via Helius endpoints. Both the HTTP RPC client and WebSocket subscription
// client are created on first use and reused for all subsequent calls.
//
// This module also exports two new functions (Phase 10 additions):
//   - sendAndConfirmWithFallback() — Sends a signed transaction, then races
//     WebSocket confirmation against HTTP polling to ensure confirmation
//     never hangs (even if the Helius WebSocket dies).
//   - resetRpcConnections() — Clears stale singletons so the next scan
//     gets fresh connections (called reactively after WebSocket failure).
//
// The singleton pattern follows browser.runtime.ts — module-level variables
// hold the instances, getter functions create them on demand.
//
// Why singletons? Creating a new RPC client per call would work, but
// WebSocket connections have setup overhead. Reusing one connection
// for the entire process lifetime is more efficient and avoids
// connection churn.

import {
  createSolanaRpc,
  createSolanaRpcSubscriptions,
  getBase64EncodedWireTransaction,
  mainnet,
  type RpcMainnet,
  type RpcSubscriptionsMainnet,
  sendAndConfirmTransactionFactory,
  type Signature,
  type SolanaRpcApiMainnet,
  type SolanaRpcSubscriptionsApi,
} from '@solana/kit';
// Import the performance timer for measuring confirmation duration.
// performance.now() is monotonic and sub-millisecond — ideal for timing.
import { performance } from 'perf_hooks';

// Import config helpers that read the Helius endpoint URLs from env vars.
// getHeliusRpcUrl() reads HELIUS_RPC_URL, getHeliusWssUrl() derives the WSS version.
import { getHeliusRpcUrl, getHeliusWssUrl } from './wallet-config';

// ============================================
// Type aliases for the RPC client types
// ============================================
// @solana/kit uses branded URL types to enforce cluster-specific typing.
// Our backend ALWAYS connects to mainnet (production Solana), so we brand
// URLs with mainnet() which produces mainnet-specific RPC client types.
// This resolves the union type issue where sendAndConfirmTransactionFactory
// requires a single cluster type (not a union of mainnet | devnet | testnet).
//
// SolanaRpcApiMainnet excludes test-only methods like requestAirdrop().
// SolanaRpcSubscriptionsApi is the same for all clusters (no cluster-specific subscriptions).

// The mainnet HTTP RPC client type — has .getBalance(), .getLatestBlockhash(), etc.
// Uses SolanaRpcApiMainnet (excludes test-only requestAirdrop).
type MainnetRpc = RpcMainnet<SolanaRpcApiMainnet>;

// The mainnet WebSocket subscription client type — used for tx confirmation events.
type MainnetRpcSubscriptions = RpcSubscriptionsMainnet<SolanaRpcSubscriptionsApi>;

// ============================================
// Module-level singletons (lazy initialization)
// ============================================
// These start as null and are created on first access via the getter functions.
// Once created, they persist for the lifetime of the Node.js process.

// The HTTP RPC client — used for balance queries, blockhash fetching,
// transaction submission, and all other JSON-RPC calls.
let rpc: MainnetRpc | null = null;

// The WebSocket subscription client — used by sendAndConfirmTransactionFactory
// to subscribe to signature status updates for transaction confirmation.
let rpcSubscriptions: MainnetRpcSubscriptions | null = null;

// The combined send-and-confirm function — wraps both RPC and WebSocket
// into a single function that sends a transaction and waits for confirmation.

let sendAndConfirm: ReturnType<typeof sendAndConfirmTransactionFactory> | null = null;

// ============================================
// Constants
// ============================================

// How often the HTTP polling loop checks for transaction confirmation.
// 1 second is the same interval used by the browser-side wallet-provider.ts
// polling loop (lines 1500-1560). This is frequent enough to detect
// 'processed' confirmation (~400ms) within one iteration.
const POLL_INTERVAL_MS = 1_000;

// ============================================
// Getter functions
// ============================================
// Each getter creates the singleton on first call, then returns the cached instance.
// If the env var is missing, getHeliusRpcUrl() throws — the error propagates up
// to the caller (usually fundSessionWallet or reclaimSessionWallet).

/**
 * Returns the cached Solana HTTP RPC client, creating it on first call.
 * The RPC client is used for all JSON-RPC method calls to the Solana network:
 * - getBalance() — check wallet balances
 * - getLatestBlockhash() — get blockhash for transaction lifetime
 * - sendTransaction() — submit signed transactions
 *
 * Under the hood, createSolanaRpc() creates a client that makes HTTP POST
 * requests to the Helius endpoint. It does NOT open a persistent connection.
 *
 * @returns The Solana RPC client instance (mainnet-branded)
 */
export function getSolanaRpc(): MainnetRpc {
  if (!rpc) {
    // Create the RPC client pointed at the Helius HTTP endpoint.
    // getHeliusRpcUrl() reads HELIUS_RPC_URL from process.env (throws if missing).
    // mainnet() brands the URL string with the mainnet cluster type so TypeScript
    // knows this is a mainnet RPC client (not devnet or testnet).
    const url = getHeliusRpcUrl();
    rpc = createSolanaRpc(mainnet(url)) as MainnetRpc;
    console.log('[Wallet] Solana RPC client initialized');
  }
  return rpc;
}

/**
 * Returns the cached Solana WebSocket subscription client, creating it on first call.
 * The subscription client is used by sendAndConfirmTransactionFactory to listen
 * for signature status updates — it's how we know a transaction was confirmed.
 *
 * Under the hood, createSolanaRpcSubscriptions() opens a WebSocket connection
 * to the Helius WSS endpoint. This IS a persistent connection.
 *
 * NOTE (Pitfall #2 from research): Helius WebSocket connections have a 10-minute
 * inactivity timer. The sendAndConfirmWithFallback() function handles this by
 * racing WebSocket confirmation against HTTP polling — if the WebSocket is dead,
 * polling picks up the confirmation seamlessly.
 *
 * @returns The Solana RPC subscriptions client instance (mainnet-branded)
 */
export function getSolanaRpcSubscriptions(): MainnetRpcSubscriptions {
  if (!rpcSubscriptions) {
    // Create the WebSocket subscription client pointed at the Helius WSS endpoint.
    // getHeliusWssUrl() derives WSS URL from the HTTP URL (https:// -> wss://).
    // mainnet() brands it as mainnet to match the RPC client's cluster type.
    const wssUrl = getHeliusWssUrl();
    rpcSubscriptions = createSolanaRpcSubscriptions(mainnet(wssUrl)) as MainnetRpcSubscriptions;
    console.log('[Wallet] Solana RPC subscriptions client initialized');
  }
  return rpcSubscriptions;
}

/**
 * Returns the cached send-and-confirm function, creating it on first call.
 * This is the idiomatic @solana/kit way to send a signed transaction and
 * wait for it to be confirmed on-chain. It combines:
 * - HTTP RPC (to submit the transaction)
 * - WebSocket (to subscribe to confirmation events)
 *
 * Usage: `await getSendAndConfirm()(signedTx, { commitment: 'confirmed' })`
 *
 * NOTE: For production wallet operations (funding, reclaim), prefer
 * sendAndConfirmWithFallback() which adds HTTP polling as a fallback
 * for when the WebSocket connection is dead.
 *
 * @returns A function that takes a signed transaction and sends + confirms it
 */
export function getSendAndConfirm(): ReturnType<typeof sendAndConfirmTransactionFactory> {
  if (!sendAndConfirm) {
    // Create the send-and-confirm function using both the HTTP RPC client
    // (for submitting the transaction) and the WebSocket client (for
    // subscribing to confirmation events).
    sendAndConfirm = sendAndConfirmTransactionFactory({
      rpc: getSolanaRpc(),
      rpcSubscriptions: getSolanaRpcSubscriptions(),
    });
    console.log('[Wallet] Send-and-confirm factory initialized');
  }
  return sendAndConfirm;
}

// ============================================
// sendAndConfirmWithFallback — Resilient transaction confirmation
// ============================================
// This is the Phase 10 replacement for direct getSendAndConfirm() calls.
// It separates sending (always via HTTP) from confirming (WebSocket race
// against HTTP polling), ensuring confirmation never hangs even if the
// Helius WebSocket connection is dead.
//
// Flow:
//   1. Send the signed transaction via HTTP (rpc.sendTransaction)
//   2. Race three confirmation paths:
//      a. WebSocket: uses sendAndConfirmTransactionFactory (may double-send,
//         but Solana deduplicates same-signature transactions)
//      b. HTTP polling: polls getSignatureStatuses every 1 second
//      c. Timeout: rejects after timeoutMs, aborts everything
//   3. The first path to confirm wins; loser branches are aborted
//      via AbortController (INST-03: no Promise.race memory leaks)
//
// Per locked decision:
//   - WebSocket failure triggers a subtle SSE note "Switched to polling mode"
//   - HTTP polling is always running in parallel (not just as fallback)

/**
 * Options for sendAndConfirmWithFallback().
 */
interface FallbackConfirmOptions {
  /** Target commitment level: 'processed' (fastest) or 'confirmed' (supermajority) */
  commitment: 'processed' | 'confirmed';

  /** Maximum time in milliseconds to wait for confirmation before rejecting */
  timeoutMs: number;

  /** Optional SSE sendLog callback for streaming status messages to the frontend */
  sendLog?: (message: string) => void;
}

/**
 * Sends a signed transaction and confirms it with WebSocket + HTTP polling fallback.
 *
 * This function is the resilient replacement for the old pattern of:
 *   `await getSendAndConfirm()(signedTx, { commitment: 'confirmed' })`
 *
 * It handles three failure modes that the old pattern couldn't:
 *   1. WebSocket dead (Helius 10-min inactivity timeout) — polling confirms
 *   2. WebSocket slow — polling may win the race and confirm faster
 *   3. Both paths slow — timeout rejects after timeoutMs, aborting everything
 *
 * The AbortController ensures no lingering promises after the race resolves:
 *   - If WebSocket wins: polling loop sees signal.aborted and stops
 *   - If polling wins: WebSocket subscription is ignored (can't abort @solana/kit's
 *     internal subscription, but the promise result is discarded)
 *   - If timeout fires: both paths are signaled to stop via abort()
 *
 * @param signedTransaction - The signed transaction (must have blockhash lifetime)
 * @param options - Commitment level, timeout, and optional sendLog callback
 * @throws Error if the transaction fails on-chain or times out
 */

export async function sendAndConfirmWithFallback(
  // eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types, @typescript-eslint/no-explicit-any
  signedTransaction: any,
  options: FallbackConfirmOptions,
): Promise<void> {
  const start = performance.now();
  const rpcClient = getSolanaRpc();

  // ---- Step 1: Send the transaction via HTTP ----
  // Use rpc.sendTransaction() directly (same pattern as wallet-swap.ts line 281-283).
  // This returns the transaction signature immediately without waiting for confirmation.
  // getBase64EncodedWireTransaction() serializes the signed transaction to base64 wire format.
  const wireTransaction = getBase64EncodedWireTransaction(signedTransaction);
  // RPCL-01: skipPreflight skips the redundant RPC simulation round-trip (~200-500ms).
  // Our transactions are simple SOL transfers built by the server — we know they are valid.
  // The RPC node would normally re-simulate before forwarding to a leader, but for
  // server-built transfers this adds latency with no safety benefit.
  const signature = await rpcClient
    .sendTransaction(wireTransaction, { encoding: 'base64', skipPreflight: true })
    .send();

  console.log(`[Wallet] Transaction sent via HTTP, signature: ${signature}`);

  // ---- Step 2: Set up the shared AbortController ----
  // All three racing paths (WebSocket, polling, timeout) share this controller.
  // When one path wins, the finally block calls abort() to cancel the others.
  // This prevents Promise.race memory leaks (INST-03 requirement).
  const abortController = new AbortController();
  const { signal } = abortController;

  // Track whether WebSocket failed (for the subtle SSE note)
  let wsFailed = false;

  // Track the timeout timer ID for cleanup in the finally block
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  try {
    await Promise.race([
      // ---- Path A: WebSocket confirmation ----
      // Uses the existing sendAndConfirmTransactionFactory which internally
      // sends the transaction again (double-send is harmless — Solana deduplicates
      // transactions with the same signature + blockhash) and subscribes to
      // WebSocket signature notifications.
      //
      // Wrapped in try/catch so that WebSocket failure doesn't reject the race —
      // instead, we log the fallback event and return a never-resolving promise
      // so the polling path can win.
      (async () => {
        try {
          const sendAndConfirmFn = getSendAndConfirm();
          await sendAndConfirmFn(signedTransaction, { commitment: options.commitment });
          // WebSocket path confirmed successfully
        } catch (wsError: unknown) {
          // WebSocket path failed (dead connection, subscription error, etc.)
          // This is expected when Helius WebSocket has timed out (10-min inactivity).
          // Log the fallback event and let the polling path handle confirmation.
          wsFailed = true;
          const reason = wsError instanceof Error ? wsError.message : String(wsError);
          console.log(`[Wallet] WebSocket confirmation failed, falling back to polling: ${reason}`);

          // Per locked decision: show a subtle SSE note when switching to polling
          options.sendLog?.('Switched to polling mode');

          // Return a never-resolving promise so this path doesn't win the race.
          // The polling path or timeout will resolve/reject instead.
          // The AbortController will clean this up when the race ends.
          return new Promise<void>(() => {});
        }
      })(),

      // ---- Path B: HTTP polling confirmation ----
      // Polls getSignatureStatuses every POLL_INTERVAL_MS until the transaction
      // reaches the target commitment level. This path always runs in parallel
      // with WebSocket — it's not activated only on WebSocket failure.
      //
      // Pattern adapted from browser-side wallet-provider.ts (lines 1500-1560).
      confirmViaPolling(rpcClient, signature as string as Signature, options.commitment, signal),

      // ---- Path C: Timeout ----
      // Rejects after timeoutMs. Before rejecting, calls abort() on the controller
      // to signal both other paths to stop.
      new Promise<never>((_resolve, reject) => {
        timeoutId = setTimeout(() => {
          // Abort all racing branches before rejecting
          abortController.abort();
          reject(new Error(`[Wallet] Transaction confirmation timed out after ${options.timeoutMs}ms`));
        }, options.timeoutMs);
      }),
    ]);

    // ---- Confirmation succeeded ----
    const durationMs = Math.round(performance.now() - start);
    console.log(`[Wallet] Transaction confirmed in ${durationMs}ms (ws_failed=${wsFailed})`);
  } finally {
    // ---- Cleanup (always runs) ----
    // Clear the timeout timer so it doesn't fire after confirmation succeeded.
    if (timeoutId) {
      clearTimeout(timeoutId);
    }

    // Abort all racing branches to prevent lingering promises.
    // If WebSocket won: polling loop stops. If polling won: WebSocket result is discarded.
    // If timeout fired: both paths get the abort signal.
    // Calling abort() on an already-aborted controller is a no-op (safe to call twice).
    abortController.abort();
  }
}

// ============================================
// confirmViaPolling — HTTP polling confirmation loop
// ============================================
// Polls getSignatureStatuses every POLL_INTERVAL_MS until the transaction
// reaches the target commitment level or the AbortSignal fires.
//
// This is the same approach used by the browser-side wallet-provider.ts
// (lines 1500-1560), adapted for the Node.js server side.
//
// How getSignatureStatuses works:
//   - Takes an array of transaction signatures
//   - Returns an array of status objects (or null if not found yet)
//   - Each status has: confirmationStatus ('processed' | 'confirmed' | 'finalized')
//     and err (null on success, object on failure)
//   - We check if confirmationStatus >= our target commitment

/**
 * Polls getSignatureStatuses until the transaction reaches the target commitment.
 *
 * @param rpcClient - The Solana HTTP RPC client
 * @param signature - The transaction signature to poll for
 * @param commitment - Target commitment level ('processed' or 'confirmed')
 * @param signal - AbortSignal to stop polling when another path wins
 * @throws Error if the transaction has an on-chain error
 */
async function confirmViaPolling(
  rpcClient: MainnetRpc,
  signature: Signature,
  commitment: 'processed' | 'confirmed',
  signal: AbortSignal,
): Promise<void> {
  // Commitment hierarchy: processed < confirmed < finalized.
  // If our target is 'processed', both 'confirmed' and 'finalized' also satisfy it.
  // If our target is 'confirmed', only 'confirmed' and 'finalized' satisfy it.
  const validStatuses: string[] =
    commitment === 'processed' ? ['processed', 'confirmed', 'finalized'] : ['confirmed', 'finalized'];

  // Keep polling until the signal is aborted (meaning another path won the race)
  while (!signal.aborted) {
    try {
      // Query the transaction's confirmation status from the Solana network.
      // getSignatureStatuses takes an array and returns an array of statuses.
      // We pass { searchTransactionHistory: false } for faster lookups —
      // our transaction was just sent, so it should be in the recent cache.
      const { value: statuses } = await rpcClient.getSignatureStatuses([signature]).send();

      // Check if we got a status for our transaction
      const status = statuses?.[0];

      if (status) {
        // Check for on-chain transaction error (e.g., insufficient funds, program error).
        // If the transaction failed on-chain, throw immediately — no point waiting.
        if (status.err) {
          throw new Error(`[Wallet] Transaction failed on-chain: ${JSON.stringify(status.err)}`);
        }

        // Check if the confirmation status meets our target commitment level.
        // confirmationStatus is a string: 'processed', 'confirmed', or 'finalized'.
        if (status.confirmationStatus && validStatuses.includes(status.confirmationStatus)) {
          // Transaction is confirmed at or above our target level!
          return;
        }
      }
    } catch (error: unknown) {
      // If the error is from an aborted signal, just exit the loop silently.
      // This happens when another path (WebSocket or timeout) won the race.
      if (signal.aborted) return;

      // Re-throw on-chain transaction errors (these are real failures)
      if (error instanceof Error && error.message.includes('Transaction failed on-chain')) {
        throw error;
      }

      // For network errors (RPC timeout, connection refused), log and continue polling.
      // The next iteration will retry the RPC call.
      console.warn(`[Wallet] Polling error (will retry): ${error instanceof Error ? error.message : String(error)}`);
    }

    // ---- Wait before the next poll iteration ----
    // Use a signal-aware sleep so we stop immediately when aborted.
    // Without this, we'd wait the full POLL_INTERVAL_MS even after abort.
    if (signal.aborted) return;

    await new Promise<void>((resolve) => {
      // Create a timer that resolves after POLL_INTERVAL_MS
      const timer = setTimeout(resolve, POLL_INTERVAL_MS);

      // If the signal fires before the timer, clear the timer and resolve immediately.
      // The { once: true } option auto-removes the listener after it fires.
      const onAbort = () => {
        clearTimeout(timer);
        resolve();
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }
}

// ============================================
// resetRpcConnections — Clear stale singletons
// ============================================
// Called reactively when a WebSocket failure is detected.
// By setting all singletons to null, the next getter call will create
// fresh connections. This is the "reactive reset" approach recommended
// in the research doc — no proactive heartbeat, no mid-scan reconnect.
//
// Typical call site: between scans, after a scan that had WebSocket fallback.

/**
 * Resets all RPC connection singletons so the next call creates fresh ones.
 *
 * Call this between scans when a WebSocket failure was detected during the
 * previous scan. This ensures the next scan gets a fresh WebSocket connection
 * instead of reusing a potentially dead one.
 *
 * Safe to call at any time — the next getSolanaRpc() / getSolanaRpcSubscriptions()
 * call will simply re-create the singletons.
 */
export function resetRpcConnections(): void {
  // Clear all three singletons. Setting to null means the getter functions
  // will recreate them on next access.
  rpc = null;
  rpcSubscriptions = null;
  sendAndConfirm = null;

  console.log('[Wallet] RPC connections reset');
}
