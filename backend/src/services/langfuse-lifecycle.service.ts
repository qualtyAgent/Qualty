import { createConnection, Socket } from 'net';

import { Injectable, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';

import { getLangfuse, shutdownLangfuse } from '../utils/langfuse';

/**
 * Try to open a TCP connection to `host:port`. Resolves `true` if the port is
 * accepting connections, `false` if it's unreachable (ECONNREFUSED / timeout).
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

/**
 * Langfuse client lifecycle — eager init on startup, flush on shutdown.
 *
 * On startup: eagerly initializes the Langfuse client so you get an immediate
 * "[Langfuse] Tracing enabled" log (or silence if env vars are missing).
 * When the base URL is a localhost address (local dev via SSH tunnel), it also
 * verifies the port is reachable and **crashes** if the tunnel isn't running —
 * this prevents silent "network error" spam throughout the session.
 *
 * On shutdown: flushes buffered trace events so the last batch isn't lost.
 */
@Injectable()
export class LangfuseLifecycleService implements OnModuleInit, OnApplicationShutdown {
  /**
   * Eagerly initialize — logs connection info or silently disables if no env vars.
   * When running locally (localhost base URL), verifies the SSH tunnel is up.
   */
  async onModuleInit(): Promise<void> {
    const client = getLangfuse();

    // No Langfuse keys configured — tracing is disabled, nothing to check.
    if (!client) return;

    // Parse the configured base URL to see if it's a localhost address.
    // Only localhost URLs need a tunnel — remote URLs (production) are always reachable.
    const baseUrl = process.env.LANGFUSE_BASE_URL || 'http://localhost:3002';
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

  /** Flush any buffered Langfuse events before the process exits. */
  async onApplicationShutdown(): Promise<void> {
    try {
      await shutdownLangfuse();
    } catch {
      // Langfuse flush errors should not block process shutdown.
    }
  }
}
