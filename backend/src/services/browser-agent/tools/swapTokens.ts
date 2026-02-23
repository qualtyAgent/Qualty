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
// Import the session budget accessor from wallet config.
// getSessionBudgetLamports: reads SESSION_BUDGET_SOL env var, converts to lamports
import { getSessionBudgetLamports } from '../wallet/wallet-config';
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
    return {
      text:
        `Swap rejected: would exceed session spending budget ` +
        `(${walletContext.backendSpentLamports}/${budgetLamports} lamports).`,
      guidanceRequested: false,
    };
  }

  // --- 5. Execute Jupiter swap ---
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

  // --- 6. Handle swap failure ---
  // Per locked decision: "On swap failure, skip and log as evidence — don't retry."
  // Return the error so the Investigator can factor it into its investigation.
  if (!result.success) {
    vlog.log(`  [swap_tokens] Swap failed: ${result.error}`);
    return {
      text: `Swap failed: ${result.error}`,
      guidanceRequested: false,
    };
  }

  // --- 7. Handle swap success ---
  // Update the cumulative spending tracker so subsequent swaps can budget-check correctly.
  // This mirrors the browser-side __WALLET_BUDGET__ tracking, but for server-side swaps.
  walletContext.backendSpentLamports += amountLamports;

  // Format a human-readable success message for the Investigator.
  // Include the transaction signature so it could be looked up on-chain if needed.
  const outputAmount = result.outputAmount || 'unknown';
  const shortMint = mintAddress.slice(0, 8) + '...';
  const shortSig = result.signature ? result.signature.slice(0, 12) + '...' : 'n/a';

  vlog.log(
    `  [swap_tokens] Success: ${amountSol.toFixed(4)} SOL -> ${outputAmount} tokens (${shortMint}) | sig=${shortSig}`,
  );

  return {
    text:
      `Swap succeeded: ${amountSol.toFixed(4)} SOL -> ${outputAmount} tokens.\n` +
      `Token: ${mintAddress}\n` +
      `Signature: ${result.signature}\n` +
      `Use get_wallet_balance to verify the tokens arrived.`,
    guidanceRequested: false,
  };
}
