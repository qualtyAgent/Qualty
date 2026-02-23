// ============================================
// browser-lifecycle.service.ts — NestJS lifecycle hooks for browser + wallet
// ============================================
// This service hooks into NestJS application lifecycle events:
//   - OnModuleInit: runs when the module starts (server boot)
//   - OnApplicationShutdown: runs when the server is shutting down
//
// On startup (onModuleInit):
//   1. Validates the funder wallet configuration (key format + on-chain balance)
//   2. Recovers any orphaned wallets from a previous crash
//   3. Logs "Wallet infrastructure ready" on success
//
// On shutdown (onApplicationShutdown):
//   1. Attempts final recovery of any wallets still in the recovery file
//   2. Closes the shared Playwright browser instance
//
// The wallet infrastructure is OPTIONAL — if neither HELIUS_RPC_URL nor
// FUNDER_PRIVATE_KEY is set, the server starts normally without wallet support.
// This allows development without a Solana wallet.

import { Injectable, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';

import { shutdownLangfuse } from '../../utils/langfuse';
// Import wallet startup functions.
// validateFunderWallet: checks env vars, restores keypair, queries balance
// recoverOrphanedWallets: finds + reclaims any wallets left from previous crashes
import { recoverOrphanedWallets, validateFunderWallet } from '../browser-agent/wallet';
import { closeBrowser } from './browser.runtime';

@Injectable()
export class BrowserLifecycleService implements OnModuleInit, OnApplicationShutdown {
  // ---- Startup hook: validate wallet + recover orphans ----
  // Called automatically by NestJS when the module initializes.
  // Runs before the server starts accepting HTTP requests.
  async onModuleInit(): Promise<void> {
    // Check if wallet infrastructure is configured.
    // Both env vars must be present — partial configuration is an error.
    const hasHeliusUrl = !!process.env.HELIUS_RPC_URL;
    const hasFunderKey = !!process.env.FUNDER_PRIVATE_KEY;

    // Case 1: Neither env var set — wallet disabled (development mode).
    // This is normal for local development. The server starts without wallet
    // capabilities, and scans will report walletAvailable: false.
    if (!hasHeliusUrl && !hasFunderKey) {
      console.log('[Wallet] Wallet infrastructure disabled — HELIUS_RPC_URL and FUNDER_PRIVATE_KEY not configured');
      return;
    }

    // Case 2: One is set but not the other — configuration error.
    // This is almost certainly a mistake (e.g., the user added the RPC URL
    // but forgot the private key). Fail fast with a clear error message.
    if (hasHeliusUrl !== hasFunderKey) {
      throw new Error(
        'Wallet infrastructure partially configured — both HELIUS_RPC_URL and FUNDER_PRIVATE_KEY are required. ' +
          `Currently set: ${hasHeliusUrl ? 'HELIUS_RPC_URL' : 'FUNDER_PRIVATE_KEY'}. ` +
          `Missing: ${hasHeliusUrl ? 'FUNDER_PRIVATE_KEY' : 'HELIUS_RPC_URL'}.`,
      );
    }

    // Case 3: Both env vars set — validate and initialize wallet infrastructure.

    // Step 1: Validate the funder wallet.
    // This checks the key format, restores the KeyPairSigner, queries the on-chain
    // balance, and logs everything. If validation fails, the error propagates up
    // and NestJS will refuse to start the server.
    // (Locked decision: "Fail startup if key is missing or invalid")
    await validateFunderWallet();

    // Step 2: Recover any orphaned wallets from previous crashes.
    // This function NEVER throws — all errors are caught internally.
    // If recovery fails for some wallets, they stay in the recovery file
    // and will be retried on the next startup.
    await recoverOrphanedWallets();

    console.log('[Wallet] Wallet infrastructure ready');
  }

  // ---- Shutdown hook: cleanup browser + belt-and-suspenders wallet recovery ----
  // Called automatically by NestJS when the application receives SIGTERM/SIGINT.
  async onApplicationShutdown(): Promise<void> {
    console.log('[Server] Shutting down...');

    // Belt-and-suspenders: attempt to recover any wallets that might still be
    // in the recovery file. This handles the case where a scan was mid-flight
    // when shutdown was requested. The recovery function never throws.
    try {
      await recoverOrphanedWallets();
    } catch {
      // Defensive: recoverOrphanedWallets wraps everything in try/catch,
      // but we add another layer here just in case. Shutdown must not fail.
    }

    // Close the shared Playwright browser instance (if open)
    await closeBrowser();
    try {
      await shutdownLangfuse();
    } catch {
      // Langfuse flush errors should not block process shutdown.
    }
  }
}
