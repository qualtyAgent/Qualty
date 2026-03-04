import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';

import { CONFIG } from '../../config';
import { recoverOrphanedWallets, validateFunderWallet } from '../browser-agent/wallet';
import { closeBrowser } from './browser.runtime';

/**
 * NestJS lifecycle hooks for the Playwright browser and Solana wallet infrastructure.
 *
 * **Startup (`onModuleInit`):**
 * 1. Validates the funder wallet configuration (key format + on-chain balance)
 * 2. Recovers any orphaned wallets from a previous crash
 * 3. Logs "Wallet infrastructure ready" on success
 *
 * **Shutdown (`onApplicationShutdown`):**
 * 1. Attempts final recovery of any wallets still in the recovery file
 * 2. Closes the shared Playwright browser instance
 *
 * Wallet infrastructure is OPTIONAL — if neither `HELIUS_RPC_URL` nor
 * `FUNDER_PRIVATE_KEY` is set, the server starts normally without wallet support.
 */
@Injectable()
export class BrowserLifecycleService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(BrowserLifecycleService.name);
  /**
   * Validate wallet config and recover orphaned wallets before accepting requests.
   *
   * Three cases:
   * - Neither env var set → wallet disabled (normal for local dev)
   * - One set, one missing → config error, fail fast
   * - Both set → validate funder wallet, then recover orphans
   */
  async onModuleInit(): Promise<void> {
    const hasHeliusUrl = !!CONFIG.browser.heliusRpcUrl;
    const hasFunderKey = !!CONFIG.browser.funderPrivateKey;

    // Neither env var set — wallet disabled (development mode).
    if (!hasHeliusUrl && !hasFunderKey) {
      this.logger.log('Wallet infrastructure disabled — HELIUS_RPC_URL and FUNDER_PRIVATE_KEY not configured');
      return;
    }

    // One is set but not the other — configuration error. Fail fast.
    if (hasHeliusUrl !== hasFunderKey) {
      throw new Error(
        'Wallet infrastructure partially configured — both HELIUS_RPC_URL and FUNDER_PRIVATE_KEY are required. ' +
          `Currently set: ${hasHeliusUrl ? 'HELIUS_RPC_URL' : 'FUNDER_PRIVATE_KEY'}. ` +
          `Missing: ${hasHeliusUrl ? 'FUNDER_PRIVATE_KEY' : 'HELIUS_RPC_URL'}.`,
      );
    }

    // Both env vars set — validate funder wallet (checks key format, restores
    // KeyPairSigner, queries on-chain balance). Throws on failure → NestJS
    // refuses to start.
    await validateFunderWallet();

    // Recover any orphaned wallets from previous crashes.
    // Never throws — failed recoveries stay in the file for next startup.
    await recoverOrphanedWallets();

    this.logger.log('Wallet infrastructure ready');
  }

  /**
   * Clean up browser + belt-and-suspenders wallet recovery on SIGTERM/SIGINT.
   *
   * Attempts one final orphan recovery (handles mid-flight scans), then
   * closes the shared Playwright Chromium instance.
   */
  async onApplicationShutdown(): Promise<void> {
    this.logger.log('Shutting down...');

    // Belt-and-suspenders: recover wallets that were mid-flight at shutdown.
    try {
      await recoverOrphanedWallets();
    } catch {
      // Defensive: shutdown must not fail even if recovery somehow throws.
    }

    await closeBrowser();
  }
}
