import { Injectable, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';

import { getLangfuse, shutdownLangfuse } from '../utils/langfuse';

/**
 * Langfuse client lifecycle — eager init on startup, flush on shutdown.
 *
 * On startup: eagerly initializes the Langfuse client so you get an immediate
 * "[Langfuse] Tracing enabled" log (or silence if env vars are missing).
 * On shutdown: flushes buffered trace events so the last batch isn't lost.
 */
@Injectable()
export class LangfuseLifecycleService implements OnModuleInit, OnApplicationShutdown {
  /** Eagerly initialize — logs connection info or silently disables if no env vars. */
  onModuleInit(): void {
    getLangfuse();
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
