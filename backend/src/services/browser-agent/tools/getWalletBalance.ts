// ============================================
// tools/getWalletBalance.ts — Check session wallet SOL and token balances
// ============================================
// Queries the Solana RPC for the session wallet's SOL balance and whether
// it holds the scanned project's token. This is a Node.js-side RPC call,
// NOT a browser-side operation — it doesn't need a Playwright Page.
//
// Key behaviors:
//   - Returns SOL balance in human-readable format
//   - Only shows the scanned token balance (ignores all other SPL tokens)
//   - Dust attack protection: filtering to only the scanned token prevents
//     the agent from seeing spam tokens sent by attackers
//   - Graceful "no wallet" fallback when wallet is not configured
//
// The function takes a WalletToolContext (defined in executeTool.ts) instead
// of a Page, since this is purely a server-side RPC query.

import { address } from '@solana/kit';

import { VLog } from '../logger';
import { getSolanaRpc } from '../wallet/wallet-rpc';
// Import WalletToolContext from executeTool — defines the wallet context shape
import { WalletToolContext } from './executeTool';

// ============================================
// Constants
// ============================================

// The SPL Token Program address — the program that manages all SPL token accounts.
// This address has never changed since Solana's launch and is effectively immutable.
// We hardcode it rather than importing from a library to avoid extra dependencies.
const TOKEN_PROGRAM_ADDRESS = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

// Number of lamports in 1 SOL — Solana's smallest unit.
// 1 SOL = 1,000,000,000 lamports (9 decimal places)
const LAMPORTS_PER_SOL = 1_000_000_000;

// ============================================
// executeGetWalletBalance — Main handler for the get_wallet_balance tool
// ============================================
// Called by executeTool when the Investigator uses the get_wallet_balance tool.
// Queries the Solana network for the session wallet's balances.
//
// Flow:
//   1. Check if wallet session exists (no wallet = graceful fallback)
//   2. Query SOL balance via getBalance() RPC call
//   3. If scannedTokenAddress is set, query SPL token balances
//   4. Filter to ONLY the scanned token (dust protection)
//   5. Format and return human-readable balance text
export async function executeGetWalletBalance(
  walletContext: WalletToolContext,
  vlog: VLog,
): Promise<{ text: string; guidanceRequested: boolean }> {
  // --- 1. No wallet guard ---
  // If the wallet session is null, the scan is running without wallet capabilities.
  // This happens when the funder wallet is not configured or funding failed.
  if (!walletContext.session) {
    return {
      text: 'No wallet available for this scan.',
      guidanceRequested: false,
    };
  }

  // Extract the session address for RPC queries
  const sessionAddr = walletContext.session.sessionAddress;
  vlog.log(`  [get_wallet_balance] Querying balances for session wallet`);

  try {
    // --- 2. Query SOL balance ---
    // getBalance() returns the balance in lamports (smallest SOL unit).
    // We convert to SOL by dividing by 10^9.
    // The address() function from @solana/kit converts a string to a typed Address.
    const rpc = getSolanaRpc();
    const { value: solLamports } = await rpc.getBalance(address(sessionAddr)).send();

    // Convert lamports (bigint) to SOL (number) for human-readable display.
    // Number() is safe here — lamport balances fit well within JS number precision
    // (max ~18.4 billion SOL = 1.84e19 lamports, JS Number supports up to ~9e15).
    // For our ephemeral wallets with max 0.1 SOL, this is perfectly fine.
    const solBalance = Number(solLamports) / LAMPORTS_PER_SOL;

    // Start building the response text with SOL balance
    const lines: string[] = ['Wallet Balance:', `SOL: ${solBalance.toFixed(4)} SOL`];

    // --- 3. Query SPL token balances (scanned token only) ---
    // Only query if we know which token is being scanned.
    // walletContext.scannedTokenAddress is the Solana mint address of the token
    // the user is checking — we want to see if this wallet holds any of it.
    if (walletContext.scannedTokenAddress) {
      try {
        // getTokenAccountsByOwner() returns ALL SPL token accounts owned by this wallet.
        // We use the Token Program ID to filter to standard SPL tokens.
        // The 'jsonParsed' encoding gives us pre-decoded account data with mint, amount, etc.
        const { value: tokenAccounts } = await rpc
          .getTokenAccountsByOwner(
            address(sessionAddr),
            { programId: address(TOKEN_PROGRAM_ADDRESS) },
            { encoding: 'jsonParsed' },
          )
          .send();

        // --- 4. Filter to ONLY the scanned token ---
        // Per locked decision: ignore ALL other SPL tokens (dust attack protection).
        // Attackers airdrop worthless tokens to wallets to trick users into interacting
        // with malicious token contracts. By only showing the scanned token, we avoid
        // confusing the agent with irrelevant dust tokens.
        //
        // Each tokenAccount has nested data: account.data.parsed.info.mint
        // We compare the mint address to the scannedTokenAddress to find a match.
        const scannedAccount = tokenAccounts.find((acct: any) => {
          const parsed = acct.account?.data?.parsed;
          return parsed?.info?.mint === walletContext.scannedTokenAddress;
        });

        if (scannedAccount) {
          // Extract the human-readable balance from the parsed account data.
          // uiAmountString is the balance formatted with the token's decimals
          // (e.g., "1234.567890" for a 6-decimal token).
          const parsed = (scannedAccount as any).account?.data?.parsed;
          const uiAmount = parsed?.info?.tokenAmount?.uiAmountString || '0';
          const shortMint = walletContext.scannedTokenAddress.slice(0, 8) + '...';
          lines.push(`Scanned Token (${shortMint}): ${uiAmount}`);
        } else {
          // No token account found — wallet doesn't hold the scanned token
          const shortMint = walletContext.scannedTokenAddress.slice(0, 8) + '...';
          lines.push(`Scanned Token (${shortMint}): 0.00 (not held)`);
        }
      } catch (tokenErr: any) {
        // SPL token query failed — still return SOL balance, just note the error
        vlog.log(`  [get_wallet_balance] SPL token query failed: ${tokenErr.message}`);
        const shortMint = walletContext.scannedTokenAddress.slice(0, 8) + '...';
        lines.push(`Scanned Token (${shortMint}): query failed`);
      }
    }

    // --- 5. Format and return ---
    const formattedBalance = lines.join('\n');
    vlog.log(`  [get_wallet_balance] ${formattedBalance.replace(/\n/g, ' | ')}`);

    return {
      text: formattedBalance,
      guidanceRequested: false,
    };
  } catch (err: any) {
    // Top-level RPC failure — connection issue or invalid address
    vlog.log(`  [get_wallet_balance] RPC error: ${err.message}`);
    return {
      text: `Wallet balance query failed: ${err.message}`,
      guidanceRequested: false,
    };
  }
}
