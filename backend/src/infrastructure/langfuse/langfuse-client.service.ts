/**
 * @module Langfuse client lifecycle manager.
 *
 * Creates the Langfuse client on startup (if env vars are configured) and
 * flushes buffered events on shutdown. All trace event payloads are
 * automatically redacted via the client's `mask` callback before being sent.
 *
 * When `LANGFUSE_SECRET_KEY` / `LANGFUSE_PUBLIC_KEY` are missing,
 * {@link LangfuseClientService.getClient} returns `null` — all tracing
 * code becomes a no-op with zero overhead.
 */

import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Langfuse } from 'langfuse';
import { createConnection, Socket } from 'net';

import { CONFIG } from '../../config';
import { redactSensitiveData } from './sanitize';

// ============================================
// Port reachability check (localhost dev only)
// ============================================

/**
 * Tries to open a TCP connection to `host:port`. Resolves `true` if the port is
 * accepting connections, `false` if unreachable (ECONNREFUSED / timeout).
 * Times out after 2 seconds so startup isn't delayed if the tunnel is down.
 */
const isPortReachable = (host: string, port: number, timeoutMs = 2_000): Promise<boolean> =>
  new Promise((resolve) => {
    const socket: Socket = createConnection({ host, port, timeout: timeoutMs });

    // Connected — port is open. Clean up and resolve true.
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });

    // Connection failed (ECONNREFUSED, ENETUNREACH, etc.) — port is closed.
    socket.once('error', () => {
      socket.destroy();
      resolve(false);
    });

    // Connection attempt took too long — treat as unreachable.
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
  });

// ============================================
// LangfuseClientService
// ============================================

/**
 * Manages the Langfuse client lifecycle. Created once by `LangfuseModule.forRoot()`
 * and available globally for injection.
 *
 * On startup: creates the client (or disables tracing if env vars are missing).
 * When the base URL is localhost, verifies the port is reachable and crashes
 * if the SSH tunnel isn't running — prevents silent network error spam.
 *
 * On shutdown: flushes buffered trace events so the last batch isn't lost.
 */
@Injectable()
export class LangfuseClientService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LangfuseClientService.name);
  private client: Langfuse | null = null;

  /**
   * Creates the Langfuse client from {@link CONFIG.langfuse} and verifies
   * connectivity for localhost URLs. Called automatically by NestJS.
   */
  async onModuleInit(): Promise<void> {
    const { secretKey, publicKey, baseUrl, sampleRate, environment, release } = CONFIG.langfuse;

    // If either key is missing, disable tracing for this process.
    if (!secretKey || !publicKey) return;

    this.client = new Langfuse({
      secretKey,
      publicKey,
      baseUrl,
      // Send events in small batches for near-real-time visibility in the UI.
      flushAt: 5,
      flushInterval: 1500,
      environment,
      release,
      mask: ({ data }) => redactSensitiveData(data),
      ...(sampleRate !== undefined ? { sampleRate } : {}),
    });

    const sampleRateInfo = sampleRate !== undefined ? `, sampleRate=${sampleRate}` : '';
    this.logger.log(
      `Tracing enabled — traces will appear at ${baseUrl} (env=${environment}, release=${release}${sampleRateInfo})`,
    );

    // For localhost URLs (local dev via SSH tunnel), verify the port is reachable.
    // Remote URLs (production) are always reachable — skip the check.
    const parsed = new URL(baseUrl);
    const isLocalhost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';

    if (!isLocalhost) return;

    const port = Number(parsed.port) || (parsed.protocol === 'https:' ? 443 : 80);
    const reachable = await isPortReachable(parsed.hostname, port);

    if (!reachable) {
      throw new Error(
        `[Langfuse] Cannot reach ${baseUrl} — is the SSH tunnel running?\n` +
          `  Run: npm run tunnel:langfuse\n` +
          `  Or:  npm run tunnel          (all tunnels)`,
      );
    }
  }

  /** Flushes buffered trace events and closes the client on application shutdown. */
  async onModuleDestroy(): Promise<void> {
    if (!this.client) return;

    try {
      await this.client.shutdownAsync();
      this.logger.log('Shutdown complete — all events flushed');
    } catch {
      // Flush errors should not block process shutdown.
    }
  }

  /** Returns the Langfuse client, or `null` if tracing is disabled. */
  getClient(): Langfuse | null {
    return this.client;
  }
}
