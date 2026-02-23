// ============================================
// langfuse-lifecycle.service.ts — Langfuse client lifecycle (init + shutdown)
// ============================================
// On startup: eagerly initializes the Langfuse client so you get an immediate
// "[Langfuse] Tracing enabled" log (or silence if env vars are missing).
// On shutdown: flushes buffered trace events so the last batch isn't lost.

import { Injectable, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';

import { getLangfuse, shutdownLangfuse } from '../utils/langfuse';

@Injectable()
export class LangfuseLifecycleService implements OnModuleInit, OnApplicationShutdown {
  onModuleInit(): void {
    // Eagerly initialize — logs connection info or silently disables if no env vars.
    getLangfuse();
  }

  async onApplicationShutdown(): Promise<void> {
    try {
      await shutdownLangfuse();
    } catch {
      // Langfuse flush errors should not block process shutdown.
    }
  }
}
