// ============================================
// tools/swapTokens.ts — Execute a Jupiter swap to acquire a specific token
// ============================================
// This tool lets the Investigator acquire tokens via Jupiter aggregator.
// Use case: Some sites require token holdings to access features (staking,
// governance, token-gated content). The swap executes server-side via
// Jupiter's REST API, not through the browser.
//
// Key behaviors:
//   - Defaults to the scanned token when no mint is specified
//   - Enforces the session spending budget BEFORE executing the swap
//   - Updates backendSpentLamports after a successful swap for cumulative tracking
//   - On failure: logs the error as evidence, does NOT retry (per locked decision)
//   - Minimum swap amount enforced via SWAP_FLOOR_SOL (0.005 SOL)
//
// Budget enforcement flow:
//   The browser-side IIFE enforces budgets for in-browser transactions, but
//   Jupiter swaps go through Node.js (not the browser). This handler mirrors
//   that enforcement server-side by checking backendSpentLamports + swapCost
//   against the session budget before calling executeJupiterSwap.

// Import swap constants from the browser-agent config module.
// SWAP_FLOOR_SOL: minimum swap amount in SOL (0.005 SOL = 5,000,000 lamports)
// SWAP_DEFAULT_SLIPPAGE_BPS: slippage tolerance for token acquisition (300 = 3%)
import { SWAP_DEFAULT_SLIPPAGE_BPS, SWAP_FLOOR_SOL } from '../config';
import { VLog } from '../logger';
// Import EvidenceArtifact for emitting budget-rejection evidence (Fix #3)
import { EvidenceArtifact } from '../types';
// Import the session budget accessor from wallet config.
// getSessionBudgetLamports: reads SESSION_BUDGET_SOL env var, converts to lamports
import { getSessionBudgetLamports } from '../wallet/wallet-config';
// Import getSolanaRpc for querying SOL balance after a successful swap.
// The remaining balance is surfaced to the LLM so it can plan future spending.
import { getSolanaRpc } from '../wallet/wallet-rpc';
// Import the Jupiter swap executor and the SOL mint address constant.
// executeJupiterSwap: complete pipeline (quote -> build TX -> sign -> send)
// SOL_MINT: wrapped SOL mint address required by Jupiter for SOL->Token swaps
import { executeJupiterSwap, SOL_MINT } from '../wallet/wallet-swap';
// Import ToolResult and WalletToolContext from the dispatcher module.
// ToolResult: the { text, guidanceRequested } return shape all tool handlers use
// WalletToolContext: carries the wallet session, scanned token, and spending tracker
import { ToolResult, WalletToolContext } from './executeTool';

// ============================================
// Constants
// ============================================

// Number of lamports in 1 SOL — used to convert the SOL amount to lamports.
// 1 SOL = 1,000,000,000 lamports (9 decimal places, same as in getWalletBalance.ts)
const LAMPORTS_PER_SOL = 1_000_000_000;

// ============================================
// executeSwapTokens — Main handler for the swap_tokens tool
// ============================================
// Called by executeTool when the Investigator uses the swap_tokens tool.
// Acquires a specific token by swapping SOL via Jupiter aggregator.
//
// Flow:
//   1. Guard: check wallet session exists
//   2. Resolve target mint (explicit param or scanned token fallback)
//   3. Resolve swap amount with floor enforcement
//   4. Budget check: ensure swap won't exceed session spending limit
//   5. Execute Jupiter swap: quote -> build TX -> sign -> send
//   6. On success: update spending tracker and return result
//   7. On failure: return error message (no retry, per locked decision)
//
// @param toolInput - The LLM's tool call input: { mint?: string, amount_sol?: number }
// @param walletContext - Wallet session, scanned token address, and spending tracker
// @param vlog - Logger instance for structured log output
// @returns ToolResult with success/failure text and guidanceRequested: false
export async function executeSwapTokens(
  toolInput: Record<string, unknown>,
  walletContext: WalletToolContext,
  evidence: EvidenceArtifact[],
  vlog: VLog,
): Promise<ToolResult> {
  // --- 1. No wallet guard ---
  // If the wallet session is null, the scan is running without wallet capabilities.
  // This happens when the funder wallet is not configured or funding failed.
  if (!walletContext.session) {
    return {
      text: 'No wallet available for this scan.',
      guidanceRequested: false,
    };
  }

  // --- 2. Resolve target mint address ---
  // The LLM can specify an explicit mint address, or omit it to default to
  // the scanned token (the token the user pasted into the scan form).
  // If BOTH are null/undefined, we can't know what to swap for.
  const mintFromInput = toolInput.mint as string | undefined;
  const mintAddress = mintFromInput || walletContext.scannedTokenAddress;

  // Guard: no mint available at all
  if (!mintAddress) {
    return {
      text: 'No token mint specified and no scanned token available.',
      guidanceRequested: false,
    };
  }

  // --- 3. Resolve swap amount with floor enforcement ---
  // The LLM can specify a custom amount, but we enforce a minimum (SWAP_FLOOR_SOL).
  // Math.max ensures we never go below the floor, even if the LLM passes a smaller value.
  // Default to SWAP_FLOOR_SOL when no amount is provided.
  const rawAmountSol = toolInput.amount_sol as number | undefined;
  const amountSol = Math.max(rawAmountSol ?? SWAP_FLOOR_SOL, SWAP_FLOOR_SOL);

  // Convert SOL to lamports for Jupiter API and budget accounting.
  // Math.floor ensures we get a whole number of lamports (no fractional lamports).
  const amountLamports = Math.floor(amountSol * LAMPORTS_PER_SOL);

  // --- 4. Budget check ---
  // Read the session spending limit and check if this swap would exceed it.
  // backendSpentLamports tracks cumulative spending from all prior swaps in this session.
  // This is a fast pre-check without an RPC call — the on-chain balance is the ultimate
  // source of truth, but this prevents obviously over-budget swaps from being attempted.
  const budgetLamports = getSessionBudgetLamports();
  if (walletContext.backendSpentLamports + amountLamports > budgetLamports) {
    // Format the budget violation message with human-readable numbers
    const spentSol = (walletContext.backendSpentLamports / LAMPORTS_PER_SOL).toFixed(4);
    const budgetSol = (budgetLamports / LAMPORTS_PER_SOL).toFixed(4);
    vlog.log(
      `  [swap_tokens] Budget check failed: spent=${spentSol} SOL + ` +
        `requested=${amountSol.toFixed(4)} SOL > budget=${budgetSol} SOL`,
    );

    // Fix #3: Emit evidence artifact so the Judge knows a swap was attempted but
    // budget-limited. Without this, the claim just gets "prerequisite(s) unavailable"
    // with no specifics about what was tried and why it failed.
    evidence.push({
      type: 'negative',
      stage: 'execution_attempted',
      claim_fragment: 'swap_tokens budget',
      location: `mint:${mintAddress}`,
      payload:
        `Budget insufficient for token swap: spent ${spentSol} SOL + ` +
        `requested ${amountSol.toFixed(4)} SOL exceeds budget ${budgetSol} SOL`,
      strength: 'weak',
    });

    return {
      text:
        `Swap rejected: would exceed session spending budget ` +
        `(${walletContext.backendSpentLamports}/${budgetLamports} lamports).`,
      guidanceRequested: false,
    };
  }

  // --- 4b. On-demand funding (Fix #2) ---
  // If the wallet exists but hasn't been funded yet (connect-only mode), trigger
  // on-demand funding now. fundOnDemand uses a single-execution guard so concurrent
  // claims share one Promise — no double-funding risk.
  if (!walletContext.session.funded && walletContext.fundOnDemand) {
    vlog.log(`  [swap_tokens] Wallet not funded — triggering on-demand funding`);
    const funded = await walletContext.fundOnDemand(vlog);
    if (!funded) {
      return {
        text: 'Swap skipped: wallet funding failed (on-demand). Cannot execute Jupiter swap without SOL.',
        guidanceRequested: false,
      };
    }
  }

  // --- 5. Optimistic budget reservation (Fix #6) ---
  // Reserve the budget BEFORE the async swap to prevent parallel claims from
  // double-spending. JavaScript is single-threaded: synchronous code between two
  // `await` points is atomic. By incrementing before the await, a second concurrent
  // claim reads the already-reserved value and correctly fails the budget check.
  // On swap failure, the reservation is released so budget isn't permanently consumed.
  walletContext.backendSpentLamports += amountLamports;

  // --- 6. Execute Jupiter swap ---
  // Call the Jupiter pipeline: GET /quote -> POST /swap -> deserialize -> sign -> send.
  // SOL_MINT is the input (we're selling SOL), mintAddress is the output (we're buying tokens).
  // amountLamports is the raw amount in the input token's smallest unit (lamports for SOL).
  // SWAP_DEFAULT_SLIPPAGE_BPS controls maximum acceptable price movement (3%).
  vlog.log(
    `  [swap_tokens] Swapping ${amountSol.toFixed(4)} SOL -> ${mintAddress.slice(0, 8)}... ` +
      `(slippage=${SWAP_DEFAULT_SLIPPAGE_BPS}bps)`,
  );

  const result = await executeJupiterSwap(
    walletContext.session,
    SOL_MINT, // inputMint: we're swapping FROM SOL
    mintAddress, // outputMint: we're swapping TO this token
    String(amountLamports), // amount in lamports (Jupiter expects a string)
    SWAP_DEFAULT_SLIPPAGE_BPS,
  );

  // --- 7. Handle swap failure ---
  // Release the optimistic budget reservation on failure so the budget isn't
  // permanently consumed by a failed swap. Per locked decision: "On swap failure,
  // skip and log as evidence — don't retry."
  if (!result.success) {
    walletContext.backendSpentLamports -= amountLamports; // Release reservation
    vlog.log(`  [swap_tokens] Swap failed (budget released): ${result.error}`);
    return {
      text: `Swap failed: ${result.error}`,
      guidanceRequested: false,
    };
  }

  // --- 8. Handle swap success ---
  // Budget reservation was already applied in step 5 — no additional update needed.
  // Track the acquired mint for program-agnostic sellback (Fix #5).
  if (walletContext.session.acquiredMints) {
    walletContext.session.acquiredMints.add(mintAddress);
  }

  // Format a human-readable success message for the Investigator.
  // Use the decimal-adjusted output amount when available (Fix #4), otherwise raw units.
  const outputDisplay =
    result.outputHumanReadable || `${result.outputAmount || 'unknown'} (raw units, decimals unknown)`;
  const shortMint = mintAddress.slice(0, 8) + '...';
  const shortSig = result.signature ? result.signature.slice(0, 12) + '...' : 'n/a';

  vlog.log(
    `  [swap_tokens] Success: ${amountSol.toFixed(4)} SOL -> ${outputDisplay} tokens (${shortMint}) | sig=${shortSig}`,
  );

  // --- 9. Query remaining SOL balance after swap ---
  // Surface the remaining balance to the LLM so it can plan future spending.
  // Without this, the agent doesn't know how much SOL it has left for transaction
  // fees and may waste steps retrying operations it can't afford.
  let remainingBalanceLine = '';
  try {
    const { address: solAddress } = await import('@solana/kit');
    const rpc = getSolanaRpc();
    const { value: lamports } = await rpc.getBalance(solAddress(walletContext.session.sessionAddress)).send();
    const remainingSol = Number(lamports) / LAMPORTS_PER_SOL;
    remainingBalanceLine = `\nRemaining wallet balance: ${remainingSol.toFixed(4)} SOL`;
    vlog.log(`  [swap_tokens] Remaining balance: ${remainingSol.toFixed(4)} SOL`);
  } catch {
    // Balance query failed — non-critical, skip silently.
    // The agent can still call get_wallet_balance manually.
  }

  return {
    text:
      `Swap succeeded: ${amountSol.toFixed(4)} SOL -> ${outputDisplay} tokens.\n` +
      `Token: ${mintAddress}\n` +
      `Signature: ${result.signature}` +
      remainingBalanceLine +
      `\nUse get_wallet_balance to verify the tokens arrived.`,
    guidanceRequested: false,
  };
}
