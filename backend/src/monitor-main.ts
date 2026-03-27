import 'reflect-metadata';

import { VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { CONFIG } from './config';
import { MonitorAppModule } from './monitor-app.module';

const PORT = CONFIG.app.monitorPort;
const API_PREFIX = 'api';

async function bootstrap(): Promise<void> {
  const start = Date.now();
  const app = await NestFactory.create(MonitorAppModule);

  app.setGlobalPrefix(API_PREFIX);
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.enableShutdownHooks();

  // Safety net: force-exit if graceful shutdown stalls. Valkey connections and
  // PumpPortal WebSocket can hang during teardown. This guarantees the process
  // dies within 5 seconds of a signal.
  const forceExit = (signal: string): void => {
    setTimeout(() => {
      console.warn(`[Monitor] Graceful shutdown timed out after ${signal}, forcing exit`);
      process.exit(1);
    }, 5000).unref();
  };
  process.on('SIGTERM', () => forceExit('SIGTERM'));
  process.on('SIGINT', () => forceExit('SIGINT'));

  await app.listen(PORT);

  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  console.log(`[Monitor] Started in ${elapsed}s — listening on port ${PORT}`);
}

bootstrap().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[Monitor] Failed to bootstrap: ${message}`);
  process.exit(1);
});
