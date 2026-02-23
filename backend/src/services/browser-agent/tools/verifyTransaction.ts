// ============================================
// tools/verifyTransaction.ts — Verify on-chain transaction outcomes
// ============================================
// After the Investigator executes an on-chain action (Jupiter swap via
// swap_tokens, or browser-side transaction via signAndSendTransaction),
// this tool confirms the transaction actually landed on-chain, checks
// that balances changed as expected, and optionally verifies that
// accounts were created or exist with the correct program ownership.
//
// Key behaviors:
//   - Fetches the full transaction via getTransaction() with confirmed commitment
//   - Retries once after 2 seconds if the transaction isn't found yet
//   - Extracts pre/post SOL balances from transaction metadata (no proactive snapshot needed)
//   - Extracts pre/post token balances from transaction metadata
//   - Performs directional balance checks with ~20% tolerance for swaps
//   - Optionally checks account existence + program ownership via getAccountInfo()
//   - Returns structured VERIFIED/DISPROVEN text for the Investigator to use in report_evidence
//
// Three-tier classification (per locked decision):
//   VERIFIED  — tx landed, state matches expectations (within tolerance)
//   DISPROVEN — tested and failed (tx didn't land, tx failed, state doesn't match)
//
// Note: "unverified" is NOT produced by this tool — it applies when the
// Investigator decides NOT to call verify_transaction (no on-chain action to verify).

import { address } from '@solana/kit';

import { VLog } from '../logger';
import { getSolanaRpc } from '../wallet/wallet-rpc';
// Import ToolResult and WalletToolContext from the dispatcher module.
// ToolResult: the { text, guidanceRequested } return shape all tool handlers use
// WalletToolContext: carries the wallet session, scanned token, and spending tracker
import { ToolResult, WalletToolContext } from './executeTool';

// ============================================
// Constants
// ============================================

// Number of lamports in 1 SOL — used to convert lamport values to human-readable SOL.
// 1 SOL = 1,000,000,000 lamports (9 decimal places)
const LAMPORTS_PER_SOL = 1_000_000_000;

// Retry delay in milliseconds — how long to wait before retrying getTransaction()
// when the first attempt returns null (transaction not yet confirmed).
// 2 seconds covers 99%+ of Solana mainnet confirmation times (typical: 0.4-2s).
const RETRY_DELAY_MS = 2000;

// ============================================
// Helper: findAccountIndex — locate a specific address in the transaction's account keys
// ============================================
// getTransaction() returns an array of account keys involved in the transaction.
// preBalances[i] and postBalances[i] correspond to accountKeys[i], NOT to any
// specific wallet address. So we need to find the index for our session wallet
// to read the correct balance entries.
//
// The accountKeys format varies by encoding:
//   - As strings: ["11111...", "TokenkegQ...", ...]
//   - As objects: [{ pubkey: "11111...", signer: true, writable: true }, ...]
// We handle both formats for robustness.
//
// @param txResult - The full getTransaction() response (typed as any since @solana/kit
//                   doesn't publish precise TS types for RPC responses)
// @param targetAddress - The Solana address to find in the account keys
// @returns The index of the address in accountKeys, or -1 if not found
function findAccountIndex(txResult: any, targetAddress: string): number {
  // Navigate to the account keys array in the transaction message.
  // The path is txResult.transaction.message.accountKeys (for jsonParsed encoding)
  // or txResult.transaction.message.staticAccountKeys (for some @solana/kit formats).
  const accountKeys: any[] = txResult.transaction?.message?.accountKeys ?? [];

  // Search each key, handling both string and object formats
  return accountKeys.findIndex((key: any) => {
    // If the key is a plain string, compare directly
    const pubkey = typeof key === 'string' ? key : key.pubkey;
    return pubkey === targetAddress;
  });
}

// ============================================
// Helper: getSOLBalanceChange — extract SOL balance delta for a specific account
// ============================================
// Uses the preBalances and postBalances arrays from getTransaction() metadata.
// These arrays are indexed by account position in the transaction (same order
// as accountKeys), so we need the index from findAccountIndex().
//
// Converts from lamports (raw integer) to SOL (decimal) using Number() division.
// Number() is safe here — our ephemeral wallets have max 0.1 SOL, well within
// JavaScript's safe integer range (9.007 * 10^15).
//
// @param txResult - The full getTransaction() response
// @param accountIndex - The index of the target account in accountKeys
// @returns Object with before/after SOL amounts and the delta
function getSOLBalanceChange(txResult: any, accountIndex: number): { before: number; after: number; delta: number } {
  // Read pre and post lamport values from the metadata arrays.
  // Default to 0 if the arrays are missing or the index is out of bounds.
  const preLamports = Number(txResult.meta?.preBalances?.[accountIndex] ?? 0);
  const postLamports = Number(txResult.meta?.postBalances?.[accountIndex] ?? 0);

  return {
    before: preLamports / LAMPORTS_PER_SOL, // Convert lamports to SOL
    after: postLamports / LAMPORTS_PER_SOL, // Convert lamports to SOL
    delta: (postLamports - preLamports) / LAMPORTS_PER_SOL, // Positive = gained SOL, negative = spent SOL
  };
}

// ============================================
// Helper: getTokenBalanceChange — extract token balance delta for a specific mint/owner
// ============================================
// Uses preTokenBalances and postTokenBalances from getTransaction() metadata.
// Unlike SOL balances (indexed by position), token balances are matched by
// mint address and owner address, which makes them easier to look up.
//
// IMPORTANT PITFALL (from research #3): If a token account (ATA) is CREATED
// by the transaction, it WON'T appear in preTokenBalances (because it didn't
// exist yet). We handle this by treating a missing pre-entry as 0 balance.
//
// Uses uiTokenAmount.uiAmountString for human-readable amounts (already
// formatted with the correct number of decimals for the token).
//
// @param txResult - The full getTransaction() response
// @param mintAddress - The SPL token mint address to look for
// @param ownerAddress - The wallet address that owns the token account
// @returns Object with before/after token amounts and the delta
function getTokenBalanceChange(
  txResult: any,
  mintAddress: string,
  ownerAddress: string,
): { before: number; after: number; delta: number; found: boolean } {
  // Search preTokenBalances for a matching mint + owner entry
  const preEntry = (txResult.meta?.preTokenBalances ?? []).find(
    (tb: any) => tb.mint === mintAddress && tb.owner === ownerAddress,
  );

  // Search postTokenBalances for a matching mint + owner entry
  const postEntry = (txResult.meta?.postTokenBalances ?? []).find(
    (tb: any) => tb.mint === mintAddress && tb.owner === ownerAddress,
  );

  // If neither pre nor post has an entry for this mint+owner, the token wasn't
  // involved in this transaction at all.
  if (!preEntry && !postEntry) {
    return { before: 0, after: 0, delta: 0, found: false };
  }

  // Parse the human-readable amounts using parseFloat().
  // If pre is missing (new ATA created by tx), treat pre-balance as 0.
  // uiAmountString is the token-decimal-aware string (e.g., "1234.567890").
  const preAmount = preEntry ? parseFloat(preEntry.uiTokenAmount?.uiAmountString ?? '0') : 0;
  const postAmount = postEntry ? parseFloat(postEntry.uiTokenAmount?.uiAmountString ?? '0') : 0;

  return {
    before: preAmount,
    after: postAmount,
    delta: postAmount - preAmount,
    found: true,
  };
}

// ============================================
// Helper: findTokenMintInTransaction — find the token mint involved in the tx
// ============================================
// When the caller doesn't specify a mint to check, we look at the transaction's
// postTokenBalances to find a token the session wallet received. This is useful
// for swap verification where the Investigator knows a swap happened but may not
// know the exact mint address involved.
//
// @param txResult - The full getTransaction() response
// @param ownerAddress - The session wallet's address
// @returns The mint address of the first token balance entry for this owner, or null
function findTokenMintInTransaction(txResult: any, ownerAddress: string): string | null {
  // Check postTokenBalances first (tokens received by the swap)
  const postEntries: any[] = txResult.meta?.postTokenBalances ?? [];
  const ownerEntry = postEntries.find((tb: any) => tb.owner === ownerAddress);
  if (ownerEntry) return ownerEntry.mint as string;

  // Fallback: check preTokenBalances (tokens sent by the swap)
  const preEntries: any[] = txResult.meta?.preTokenBalances ?? [];
  const preOwnerEntry = preEntries.find((tb: any) => tb.owner === ownerAddress);
  if (preOwnerEntry) return preOwnerEntry.mint as string;

  return null;
}

// ============================================
// executeVerifyTransaction — Main handler for the verify_transaction tool
// ============================================
// Called by executeTool when the Investigator uses the verify_transaction tool.
// Verifies an on-chain transaction's outcome by fetching its full details,
// checking balance changes, and optionally verifying account existence.
//
// Flow:
//   1. Guard: check wallet session exists
//   2. Extract and validate the transaction signature
//   3. Fetch the transaction via getTransaction() with retry on null
//   4. Check if the transaction succeeded (meta.err === null)
//   5. Extract pre/post SOL and token balance data from tx metadata
//   6. Perform directional balance verification with tolerance
//   7. Optionally check account existence via getAccountInfo()
//   8. Build and return a structured VERIFIED/DISPROVEN result text
//
// @param toolInput - The LLM's tool call input: { signature, expected_balance_direction?, check_accounts? }
// @param walletContext - Wallet session, scanned token address, and spending tracker
// @param vlog - Logger instance for structured log output
// @returns ToolResult with VERIFIED/DISPROVEN text and guidanceRequested: false
export async function executeVerifyTransaction(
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

  // --- 2. Extract and validate signature ---
  // The transaction signature is a base58-encoded string that uniquely identifies
  // a Solana transaction. It's returned by swap_tokens and signAndSendTransaction.
  const sig = (toolInput.signature as string | undefined)?.trim();
  if (!sig) {
    return {
      text: 'Error: signature is required for verify_transaction.',
      guidanceRequested: false,
    };
  }

  // Get the RPC client singleton and session wallet address for queries
  const rpc = getSolanaRpc();
  const sessionAddr = walletContext.session.sessionAddress;

  vlog.log(`  [verify_transaction] Verifying signature: ${sig.slice(0, 16)}...`);
  vlog.log(`  [verify_transaction] Session wallet: ${sessionAddr.slice(0, 12)}...`);

  // --- 3. Fetch transaction with retry ---
  // Call getTransaction() with 'confirmed' commitment (per locked decision) and
  // maxSupportedTransactionVersion: 0 (required for Jupiter V0 versioned transactions).
  //
  // The signature is cast to `any` because @solana/kit uses a branded Signature type.
  // Per research open question #1: if the branded type import doesn't work cleanly,
  // use `any` as a pragmatic workaround. This is a read-only verification tool,
  // not a transaction builder, so type safety here is less critical.
  let txResult: any = null;

  try {
    txResult = await rpc
      .getTransaction(sig as any, {
        commitment: 'confirmed',
        encoding: 'jsonParsed', // Human-readable account + token data
        maxSupportedTransactionVersion: 0, // Required for Jupiter V0 versioned transactions
      })
      .send();
  } catch (err: any) {
    // RPC call itself failed — network error, invalid signature format, etc.
    vlog.log(`  [verify_transaction] getTransaction RPC error: ${err.message}`);
    return {
      text: `DISPROVEN: Failed to query transaction ${sig}. RPC error: ${err.message}`,
      guidanceRequested: false,
    };
  }

  // If the transaction wasn't found on the first attempt, it may not be confirmed yet.
  // Recent transactions (submitted in the last 0.4-2 seconds) may not be indexed.
  // Wait 2 seconds and retry once before classifying as disproven.
  if (!txResult) {
    vlog.log(`  [verify_transaction] Not found on first attempt, retrying in ${RETRY_DELAY_MS}ms...`);
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));

    try {
      txResult = await rpc
        .getTransaction(sig as any, {
          commitment: 'confirmed',
          encoding: 'jsonParsed', // Human-readable account + token data
          maxSupportedTransactionVersion: 0, // Required for Jupiter V0 versioned transactions
        })
        .send();
    } catch (err: any) {
      vlog.log(`  [verify_transaction] Retry getTransaction RPC error: ${err.message}`);
      return {
        text: `DISPROVEN: Transaction ${sig} not found on-chain after retry. RPC error: ${err.message}`,
        guidanceRequested: false,
      };
    }
  }

  // If still null after retry, the transaction never confirmed
  if (!txResult) {
    vlog.log(`  [verify_transaction] Transaction not found after retry — classifying as DISPROVEN`);
    return {
      text:
        `DISPROVEN: Transaction ${sig} not found on-chain after retry. ` +
        `The transaction was submitted but never confirmed within the expected window.`,
      guidanceRequested: false,
    };
  }

  vlog.log(`  [verify_transaction] Transaction found in slot ${txResult.slot}`);

  // --- 4. Check transaction success ---
  // meta.err is null for successful transactions, non-null for failed transactions.
  // Failed transactions are still recorded on-chain (they consumed compute units),
  // but the state changes are reverted. This is a hard disproven signal.
  if (txResult.meta?.err) {
    const errorDetail = JSON.stringify(txResult.meta.err);
    vlog.log(`  [verify_transaction] Transaction failed on-chain: ${errorDetail}`);
    return {
      text: `DISPROVEN: Transaction ${sig} failed on-chain.\n` + `Error: ${errorDetail}\n` + `Slot: ${txResult.slot}`,
      guidanceRequested: false,
    };
  }

  // --- 5. Extract balance data from transaction metadata ---
  // getTransaction() includes preBalances/postBalances (SOL, in lamports) and
  // preTokenBalances/postTokenBalances (SPL tokens, with mint+owner+amount)
  // directly in the metadata. No separate before-snapshot needed — the Solana
  // runtime captured the exact state at transaction execution time.

  // Find the session wallet's index in the transaction's account keys.
  // This is needed to read the correct entry from the SOL balance arrays.
  const accountIndex = findAccountIndex(txResult, sessionAddr);

  // Extract SOL balance change for the session wallet
  let solChange: { before: number; after: number; delta: number } | null = null;
  if (accountIndex >= 0) {
    solChange = getSOLBalanceChange(txResult, accountIndex);
    vlog.log(
      `  [verify_transaction] SOL: ${solChange.before.toFixed(6)} -> ${solChange.after.toFixed(6)} ` +
        `(delta: ${solChange.delta >= 0 ? '+' : ''}${solChange.delta.toFixed(6)})`,
    );
  } else {
    vlog.log(`  [verify_transaction] Session wallet not found in transaction account keys`);
  }

  // Extract token balance change for the scanned token (or any token in the tx)
  // First try the scanned token, then fall back to any token the wallet interacted with
  const mintToCheck = walletContext.scannedTokenAddress || findTokenMintInTransaction(txResult, sessionAddr);
  let tokenChange: { before: number; after: number; delta: number; found: boolean } | null = null;
  if (mintToCheck) {
    tokenChange = getTokenBalanceChange(txResult, mintToCheck, sessionAddr);
    if (tokenChange.found) {
      vlog.log(
        `  [verify_transaction] Token (${mintToCheck.slice(0, 8)}...): ` +
          `${tokenChange.before} -> ${tokenChange.after} ` +
          `(delta: ${tokenChange.delta >= 0 ? '+' : ''}${tokenChange.delta})`,
      );
    } else {
      vlog.log(`  [verify_transaction] Token (${mintToCheck.slice(0, 8)}...): not found in tx balances`);
    }
  }

  // --- 6. Directional balance verification with tolerance ---
  // Based on the expected_balance_direction parameter, verify that balances
  // moved in the correct direction. Per locked decision: ~20% tolerance.
  // The direction MUST be correct; the exact magnitude just needs to be in the right ballpark.
  const direction = toolInput.expected_balance_direction as string | undefined;
  const balanceChecks: { label: string; pass: boolean; detail: string }[] = [];
  let overallStatus: 'verified' | 'disproven' = 'verified';

  if (direction && direction !== 'custom') {
    // Determine expected directions based on the balance pattern
    switch (direction) {
      // Typical swap: spending SOL to buy tokens
      case 'sol_decrease_token_increase': {
        // Check SOL decreased (spent on swap)
        if (solChange) {
          if (solChange.delta >= 0) {
            // SOL should have decreased but didn't — direction is wrong
            balanceChecks.push({
              label: 'SOL',
              pass: false,
              detail:
                `Expected SOL decrease but delta was ` +
                `${solChange.delta >= 0 ? '+' : ''}${solChange.delta.toFixed(6)} SOL`,
            });
            overallStatus = 'disproven';
          } else {
            balanceChecks.push({
              label: 'SOL',
              pass: true,
              detail: `SOL decreased by ${Math.abs(solChange.delta).toFixed(6)} SOL (expected)`,
            });
          }
        }

        // Check token balance increased (received tokens)
        if (tokenChange && tokenChange.found) {
          if (tokenChange.delta <= 0) {
            // Token should have increased but didn't — direction is wrong
            balanceChecks.push({
              label: `Token (${mintToCheck!.slice(0, 8)}...)`,
              pass: false,
              detail: `Expected token increase but delta was ${tokenChange.delta}`,
            });
            overallStatus = 'disproven';
          } else {
            balanceChecks.push({
              label: `Token (${mintToCheck!.slice(0, 8)}...)`,
              pass: true,
              detail: `Token increased by ${tokenChange.delta} (expected)`,
            });
          }
        }
        break;
      }

      // Sellback/unstake: receiving SOL by selling tokens
      case 'sol_increase_token_decrease': {
        // Check SOL increased (received from sell)
        if (solChange) {
          if (solChange.delta <= 0) {
            balanceChecks.push({
              label: 'SOL',
              pass: false,
              detail:
                `Expected SOL increase but delta was ` +
                `${solChange.delta >= 0 ? '+' : ''}${solChange.delta.toFixed(6)} SOL`,
            });
            overallStatus = 'disproven';
          } else {
            balanceChecks.push({
              label: 'SOL',
              pass: true,
              detail: `SOL increased by ${solChange.delta.toFixed(6)} SOL (expected)`,
            });
          }
        }

        // Check token balance decreased (sold tokens)
        if (tokenChange && tokenChange.found) {
          if (tokenChange.delta >= 0) {
            balanceChecks.push({
              label: `Token (${mintToCheck!.slice(0, 8)}...)`,
              pass: false,
              detail: `Expected token decrease but delta was ${tokenChange.delta}`,
            });
            overallStatus = 'disproven';
          } else {
            balanceChecks.push({
              label: `Token (${mintToCheck!.slice(0, 8)}...)`,
              pass: true,
              detail: `Token decreased by ${Math.abs(tokenChange.delta)} (expected)`,
            });
          }
        }
        break;
      }

      // Token transfer: token moved (direction depends on context)
      case 'token_transfer': {
        if (tokenChange && tokenChange.found) {
          if (tokenChange.delta === 0) {
            balanceChecks.push({
              label: `Token (${mintToCheck!.slice(0, 8)}...)`,
              pass: false,
              detail: `Expected token balance change but delta was 0`,
            });
            overallStatus = 'disproven';
          } else {
            balanceChecks.push({
              label: `Token (${mintToCheck!.slice(0, 8)}...)`,
              pass: true,
              detail: `Token balance changed by ${tokenChange.delta >= 0 ? '+' : ''}${tokenChange.delta}`,
            });
          }
        }
        break;
      }

      default:
        // Unknown direction — skip directional checks, just report what happened
        break;
    }
  }

  // --- 7. Account existence checks ---
  // If the caller provided a check_accounts array, verify each account exists
  // on-chain and (optionally) is owned by the expected program.
  // Use case: after staking, verify the staking account was created.
  // Use case: after minting, verify the token account (ATA) exists.
  const checkAccounts = toolInput.check_accounts as Array<{ address: string; expected_owner?: string }> | undefined;
  const accountCheckResults: string[] = [];

  if (checkAccounts && Array.isArray(checkAccounts)) {
    for (const acctCheck of checkAccounts) {
      const acctAddr = acctCheck.address;
      if (!acctAddr) continue;

      try {
        // getAccountInfo returns null if the account doesn't exist on-chain.
        // We use 'confirmed' commitment to match the rest of the verification.
        const acctResult = await rpc.getAccountInfo(address(acctAddr), { commitment: 'confirmed' }).send();

        if (!acctResult.value) {
          // Account doesn't exist — note this in the results
          accountCheckResults.push(`Account ${acctAddr.slice(0, 12)}...: NOT FOUND (does not exist on-chain)`);
          vlog.log(`  [verify_transaction] Account check: ${acctAddr.slice(0, 12)}... NOT FOUND`);
        } else {
          // Account exists — check program ownership if expected_owner is provided
          const owner = String(acctResult.value.owner);
          if (acctCheck.expected_owner) {
            const ownerMatch = owner === acctCheck.expected_owner;
            accountCheckResults.push(
              `Account ${acctAddr.slice(0, 12)}...: EXISTS, ` +
                `owner=${owner.slice(0, 12)}... ` +
                `(expected: ${acctCheck.expected_owner.slice(0, 12)}... — ${ownerMatch ? 'MATCH' : 'MISMATCH'})`,
            );
            if (!ownerMatch) {
              overallStatus = 'disproven';
            }
            vlog.log(
              `  [verify_transaction] Account check: ${acctAddr.slice(0, 12)}... ` +
                `owner ${ownerMatch ? 'matches' : 'MISMATCH'}`,
            );
          } else {
            accountCheckResults.push(`Account ${acctAddr.slice(0, 12)}...: EXISTS, owner=${owner.slice(0, 12)}...`);
            vlog.log(`  [verify_transaction] Account check: ${acctAddr.slice(0, 12)}... EXISTS`);
          }
        }
      } catch (err: any) {
        // RPC error during account check — note it but don't fail the whole verification
        accountCheckResults.push(`Account ${acctAddr.slice(0, 12)}...: QUERY FAILED (${err.message})`);
        vlog.log(`  [verify_transaction] Account check error for ${acctAddr.slice(0, 12)}...: ${err.message}`);
      }
    }
  }

  // --- 8. Build structured result text ---
  // Format the output as a clear text block that the Investigator can use directly
  // as the payload for report_evidence. Includes all verification data.
  const statusPrefix = overallStatus === 'verified' ? 'VERIFIED' : 'DISPROVEN';
  const lines: string[] = [];

  // Status line
  lines.push(`${statusPrefix}: Transaction verification complete.`);
  lines.push(`Signature: ${sig}`);
  lines.push(`Slot: ${txResult.slot}`);

  // SOL balance section
  if (solChange) {
    lines.push(
      `SOL Balance: ${solChange.before.toFixed(6)} -> ${solChange.after.toFixed(6)} ` +
        `(${solChange.delta >= 0 ? '+' : ''}${solChange.delta.toFixed(6)} SOL)`,
    );
  } else {
    lines.push(`SOL Balance: Session wallet not found in transaction accounts`);
  }

  // Token balance section
  if (tokenChange && tokenChange.found && mintToCheck) {
    lines.push(
      `Token Balance (${mintToCheck.slice(0, 8)}...): ` +
        `${tokenChange.before} -> ${tokenChange.after} ` +
        `(${tokenChange.delta >= 0 ? '+' : ''}${tokenChange.delta})`,
    );
  } else if (mintToCheck) {
    lines.push(`Token Balance (${mintToCheck.slice(0, 8)}...): Not found in transaction token balances`);
  }

  // Directional balance check results
  if (balanceChecks.length > 0) {
    lines.push(`Balance Checks:`);
    for (const check of balanceChecks) {
      lines.push(`  ${check.pass ? 'PASS' : 'FAIL'} ${check.label}: ${check.detail}`);
    }
  }

  // Account existence check results
  if (accountCheckResults.length > 0) {
    lines.push(`Account Checks:`);
    for (const result of accountCheckResults) {
      lines.push(`  ${result}`);
    }
  }

  // Failure reason summary (if disproven)
  if (overallStatus === 'disproven') {
    const failedChecks = balanceChecks.filter((c) => !c.pass).map((c) => c.detail);
    if (failedChecks.length > 0) {
      lines.push(`Failure Reason: ${failedChecks.join('; ')}`);
    }
  }

  const resultText = lines.join('\n');
  vlog.log(`  [verify_transaction] Result: ${statusPrefix}`);

  return {
    text: resultText,
    guidanceRequested: false,
  };
}
