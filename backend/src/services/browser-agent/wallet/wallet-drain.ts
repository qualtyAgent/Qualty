// ============================================
// wallet-drain.ts — Drain detection: balance snapshots, drain comparison, SIWS phishing evidence
// ============================================
// Provides three key capabilities for Phase 8 drain detection:
//
//   1. takeBalanceSnapshot() — Captures SOL + all SPL token balances via RPC
//   2. checkForDrain()       — Compares current balance against expected (initial - approved spending)
//   3. collectSiwsPhishingEvidence() — Reads SIWS sign-in evidence from the browser
//
// WHY THIS EXISTS:
//   When the browser agent visits potentially malicious sites, those sites may
//   attempt to drain the investigation wallet by tricking it into signing
//   unauthorized transactions. This module detects such drains by comparing
//   on-chain balance snapshots before and after each transaction-producing tool call.
//
// FLOW:
//   1. After wallet funding, orchestrator calls takeBalanceSnapshot() for the baseline
//   2. After each transaction-producing tool (click, connect_wallet, swap_tokens, run_javascript),
//      executeTool calls checkForDrain() with the initial snapshot and approved spending
//   3. If unauthorized outflow exceeds DRAIN_TOLERANCE_LAMPORTS, investigation aborts immediately
//   4. At end of investigation, orchestrator calls collectSiwsPhishingEvidence() for SIWS signals
//
// IMPORTANT:
//   - Uses @solana/kit (NOT @solana/web3.js) — consistent with the rest of the wallet module
//   - Dynamic import from executeTool.ts to avoid circular imports
//   - All DrainReport amounts are `number` (not bigint) for JSON serialization

import { address } from '@solana/kit';
import type { Page } from 'playwright';

import { DRAIN_TOLERANCE_LAMPORTS } from '../config';
import { getSolanaRpc } from './wallet-rpc';
import type { BalanceSnapshot, DrainCheckResult } from './wallet-types';

// ============================================
// Constants
// ============================================

// The SPL Token Program address — used for getTokenAccountsByOwner() queries
// to find all SPL token accounts owned by the session wallet.
// Same constant as in wallet-swap.ts — duplicated here to avoid importing
// from wallet-swap (which would add unnecessary coupling).
const TOKEN_PROGRAM_ADDRESS = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

// ============================================
// getRootDomain — Extract root domain for SIWS comparison
// ============================================
// Given a hostname like "app.example.com", returns "example.com".
// Given "example.com", returns "example.com".
// Used for SIWS phishing detection: subdomains of the same root are NOT phishing
// (e.g., app.example.com requesting sign-in as example.com is legitimate).
//
// Simple implementation: split on ".", take last 2 parts.
// This works for standard TLDs (.com, .io, .xyz) but not for ccTLDs like .co.uk.
// For our use case (crypto sites), this is sufficient — almost all use standard TLDs.
function getRootDomain(hostname: string): string {
  // Split the hostname into parts (e.g., "app.example.com" -> ["app", "example", "com"])
  const parts = hostname.split('.');

  // If 2 or fewer parts, it's already a root domain (e.g., "example.com" or "localhost")
  if (parts.length <= 2) return hostname;

  // Take the last 2 parts — this gives us "example.com" from "app.example.com"
  return parts.slice(-2).join('.');
}

// ============================================
// SiwsPhishingSignal — Evidence of SIWS domain mismatch
// ============================================
// Emitted when a site requests a Sign-In With Solana (SIWS) message
// where the SIWS domain doesn't match the page's actual domain.
// This is a phishing indicator: the site is pretending to be someone else.
export interface SiwsPhishingSignal {
  // The domain claimed in the SIWS message (what the site says it is)
  siwsDomain: string;

  // The actual domain of the page requesting the signature
  pageDomain: string;

  // The full SIWS message text (for evidence logging)
  messageText: string;
}

// ============================================
// takeBalanceSnapshot — Capture full on-chain balance
// ============================================

/**
 * Takes a complete balance snapshot of the session wallet via Solana RPC.
 *
 * Queries both the native SOL balance and all SPL token account balances.
 * This is the authoritative on-chain state — not derived from evidence logs
 * or transaction history, but from direct RPC queries (per locked decision).
 *
 * SOL balance is always captured. SPL token queries are best-effort:
 * if the token query fails (RPC error, timeout), we still return a valid
 * snapshot with just the SOL balance and an empty token map.
 *
 * @param sessionAddress - The base58-encoded public key of the session wallet
 * @returns A BalanceSnapshot with SOL balance, token balances, and timestamp
 */
export async function takeBalanceSnapshot(sessionAddress: string): Promise<BalanceSnapshot> {
  // Get the cached Solana RPC client (singleton from wallet-rpc.ts)
  const rpc = getSolanaRpc();

  // ---- Query native SOL balance ----
  // getBalance() returns { value: bigint } — the raw lamport balance.
  // This is the most important number for drain detection.
  const { value: solLamports } = await rpc.getBalance(address(sessionAddress)).send();

  // ---- Query SPL token balances (best-effort) ----
  // getTokenAccountsByOwner() returns all SPL token accounts for this address.
  // We use 'jsonParsed' encoding to get pre-decoded data: mint, amount, decimals.
  // This follows the exact pattern from wallet-swap.ts sellBackTokens().
  const tokenBalances = new Map<string, string>();

  try {
    const { value: tokenAccounts } = await rpc
      .getTokenAccountsByOwner(
        address(sessionAddress),
        { programId: address(TOKEN_PROGRAM_ADDRESS) },
        { encoding: 'jsonParsed' },
      )
      .send();

    // Parse each token account and add non-zero balances to the map
    if (tokenAccounts && tokenAccounts.length > 0) {
      for (const acct of tokenAccounts) {
        // Extract parsed data — jsonParsed encoding gives us structured fields

        const parsed = (acct as any).account?.data?.parsed;

        // Extract the mint address (which token this account holds)
        const mint: string | undefined = parsed?.info?.mint;

        // Extract the raw token balance (in smallest unit)
        const rawAmount: string | undefined = parsed?.info?.tokenAmount?.amount;

        // Only track accounts with actual balances
        if (mint && rawAmount && rawAmount !== '0') {
          tokenBalances.set(mint, rawAmount);
        }
      }
    }
  } catch (err: any) {
    // Token query failure is non-fatal — SOL-only snapshot is still valuable.
    // This can happen if the RPC is overloaded or the token program query times out.
    // The drain check will still work for SOL drains (the most common attack).
    console.warn(`[Drain] SPL token query failed (SOL-only snapshot): ${err.message}`);
  }

  return {
    solLamports,
    tokenBalances,
    timestamp: new Date().toISOString(),
  };
}

// ============================================
// checkForDrain — Compare current balance against expected
// ============================================

/**
 * Checks whether the investigation wallet has been drained by comparing
 * the current on-chain balance against the expected balance.
 *
 * Expected balance = initial balance - approved spending (browser + backend).
 * If the actual balance is lower than expected by more than DRAIN_TOLERANCE_LAMPORTS,
 * this is a confirmed drain and the investigation should abort immediately.
 *
 * IMPORTANT: Accepts primitive params (sessionAddress, backendSpentLamports)
 * instead of WalletToolContext to avoid circular imports. executeTool.ts imports
 * from wallet/ barrel, which includes this file — so this file CANNOT import
 * from executeTool.ts.
 *
 * @param sessionAddress - The base58-encoded public key of the session wallet
 * @param backendSpentLamports - Cumulative spending from backend-side Jupiter swaps (lamports)
 * @param page - The Playwright page for reading browser-side spending
 * @param initialSnapshot - The balance snapshot taken right after wallet funding
 * @param triggeringTool - Which tool call preceded this drain check
 * @returns DrainCheckResult indicating whether a drain was detected
 */
export async function checkForDrain(
  sessionAddress: string,
  backendSpentLamports: number,
  page: Page,
  initialSnapshot: BalanceSnapshot,
  triggeringTool: string,
): Promise<DrainCheckResult> {
  // ---- Take a fresh balance snapshot ----
  // This queries the actual on-chain state right now.
  const currentSnapshot = await takeBalanceSnapshot(sessionAddress);

  // ---- Read browser-side spending ----
  // The browser IIFE tracks spending in window.__WALLET_BUDGET__.spentLamports.
  // This covers transactions signed via the Phantom mock (browser-side).
  // Wrapped in try/catch because the page might be navigating (frame detached).
  let browserSpent = 0;
  try {
    // Use string-based evaluate to avoid TS DOM type errors in Node.js compilation
    // (per decision 03-01: string-based page.evaluate() for browser-context JS).
    browserSpent = (await page.evaluate(`
      (() => {
        try { return window.__WALLET_BUDGET__?.spentLamports || 0; }
        catch { return 0; }
      })()
    `)) as number;
  } catch {
    // Page might be navigating — default to 0 (conservative: less approved spending
    // means we're MORE likely to flag a drain, which is the safe direction).
  }

  // ---- Compute approved spending ----
  // Total approved = browser-side (signed transactions) + backend-side (Jupiter swaps).
  // Both track spending in lamports.
  const approvedSpending = browserSpent + backendSpentLamports;

  // ---- Compute expected vs actual balance ----
  // Expected = what the balance SHOULD be if no unauthorized activity occurred.
  // Actual = what the balance IS on-chain right now.
  const expectedBalance = Number(initialSnapshot.solLamports) - approvedSpending;
  const actualBalance = Number(currentSnapshot.solLamports);

  // ---- SOL drain check ----
  // If the expected balance minus the actual balance exceeds the tolerance,
  // something unauthorized happened. The tolerance accounts for priority fees,
  // rent deposits, and other small on-chain costs that aren't perfectly tracked.
  const solDrainAmount = expectedBalance - actualBalance;
  const solDrained = solDrainAmount > DRAIN_TOLERANCE_LAMPORTS;

  // ---- SPL token drain check ----
  // Check if any token that had a balance in the initial snapshot now has
  // zero or is missing from the current snapshot. This catches token-level
  // drains where the site swaps away tokens we acquired.
  let tokensDrained = false;
  for (const [mint, initialAmount] of initialSnapshot.tokenBalances) {
    // Skip tokens that were already zero in the initial snapshot
    if (initialAmount === '0') continue;

    // Check if this token still exists in the current snapshot
    const currentAmount = currentSnapshot.tokenBalances.get(mint);

    // Token is drained if it's missing or has zero balance now
    if (!currentAmount || currentAmount === '0') {
      tokensDrained = true;
      console.warn(
        `[Drain] Token ${mint.slice(0, 8)}... drained: had ${initialAmount}, now ${currentAmount || 'gone'}`,
      );
      break; // One drained token is enough to flag
    }
  }

  // ---- Build result ----
  // Drain is confirmed if either SOL or tokens were drained.
  const drained = solDrained || tokensDrained;

  if (!drained) {
    return { drained: false };
  }

  // Build the drain report with all amounts as number (not bigint) for JSON serialization
  return {
    drained: true,
    report: {
      startingBalanceLamports: Number(initialSnapshot.solLamports),
      endingBalanceLamports: Number(currentSnapshot.solLamports),
      amountDrainedLamports: Math.max(0, solDrainAmount), // Floor at 0 — negative means balance grew
      tokensDrained,
      detectedAt: new Date().toISOString(),
      triggeringTool,
    },
  };
}

// ============================================
// collectSiwsPhishingEvidence — Read SIWS domain mismatch signals from browser
// ============================================

/**
 * Reads wallet evidence from the browser and checks for SIWS domain mismatches.
 *
 * The Phantom mock IIFE stores sign-in evidence in window.__WALLET_EVIDENCE__
 * whenever a site requests signMessage() with a SIWS-formatted message. This
 * function reads that evidence, filters for SIWS entries, and checks whether
 * the claimed domain matches the actual page domain.
 *
 * A domain mismatch is a phishing indicator: the site is asking the user to
 * sign in to a DIFFERENT domain than the one they're actually on. However,
 * subdomain differences are acceptable (per Claude's Discretion): app.example.com
 * requesting sign-in as example.com is NOT phishing.
 *
 * SIWS phishing signals are evidence artifacts — they do NOT trigger the drainer
 * flag on their own (per locked decision). Only actual balance drains set isDrainer.
 *
 * @param page - The Playwright page to read evidence from
 * @returns Array of phishing signals (empty if no mismatches found)
 */
export async function collectSiwsPhishingEvidence(page: Page): Promise<SiwsPhishingSignal[]> {
  // ---- Read evidence from the browser ----
  // The Phantom mock IIFE stores structured evidence in window.__WALLET_EVIDENCE__.
  // Each entry has: { isSIWS, domain, currentPageDomain, messageText, timestamp }
  // Wrapped in try/catch because the page might be closed or navigating.

  let rawEvidence: any[] = [];
  try {
    // Use string-based evaluate to avoid TS DOM type errors in Node.js compilation
    // (per decision 03-01: string-based page.evaluate() for browser-context JS).
    rawEvidence = (await page.evaluate(`
      (() => {
        try { return window.__WALLET_EVIDENCE__ || []; }
        catch { return []; }
      })()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    `)) as any[];
  } catch {
    // Page might be closed or navigating — return empty (no signals)
    return [];
  }

  // ---- Filter for SIWS entries ----
  // Only entries where isSIWS === true are relevant for domain mismatch checks.
  // Non-SIWS signMessage calls (arbitrary data signing) are not phishing indicators.
  const siwsEntries = rawEvidence.filter((entry: any) => entry.isSIWS === true);

  if (siwsEntries.length === 0) return [];

  // ---- Apply root domain matching ----
  // Claude's Discretion: subdomain differences are acceptable.
  // Only flag as phishing when the ROOT domains differ.
  // Example: app.example.com page + example.com SIWS = NOT phishing (same root).
  // Example: phishing.xyz page + example.com SIWS = PHISHING (different roots).
  const phishingSignals: SiwsPhishingSignal[] = [];

  for (const entry of siwsEntries) {
    // Extract the domains from the evidence entry
    const siwsDomain: string = entry.domain || '';
    const pageDomain: string = entry.currentPageDomain || '';

    // Skip entries with missing domain data
    if (!siwsDomain || !pageDomain) continue;

    // Compare root domains — only flag if they differ
    const siwsRoot = getRootDomain(siwsDomain);
    const pageRoot = getRootDomain(pageDomain);

    if (siwsRoot !== pageRoot) {
      // Root domains differ — this is a phishing signal
      phishingSignals.push({
        siwsDomain,
        pageDomain,
        messageText: entry.messageText || '',
      });
    }
  }

  return phishingSignals;
}
