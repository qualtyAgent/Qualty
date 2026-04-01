import 'reflect-metadata';

import { VersioningType } from '@nestjs/common';
import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import { NestFactory } from '@nestjs/core';
import { WsAdapter } from '@nestjs/platform-ws';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

import { AppModule } from './app.module';
import { CONFIG } from './config';
import { ApiValidationPipe } from './infrastructure/http/api-validation.pipe';
import { GlobalExceptionFilter } from './infrastructure/http/global-exception.filter';
import { HttpMetricsInterceptor } from './infrastructure/http/http-metrics.interceptor';
import { DRIZZLE_DB, DrizzleDB } from './infrastructure/persistence/drizzle.provider';
import { PublicApiModule } from './public-api';

const { port: PORT, clientDomain: CLIENT_DOMAIN } = CONFIG.app;
const API_PREFIX = 'api';

// CORS origin validator: allows localhost (any port) + CLIENT_DOMAIN if set
const corsOrigin = (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void): void => {
  if (!origin) return callback(null, true);

  if (/^https?:\/\/localhost(:\d+)?$/.test(origin)) return callback(null, true);

  if (CLIENT_DOMAIN && origin === CLIENT_DOMAIN) return callback(null, true);

  callback(new Error(`CORS policy: Origin ${origin} not allowed`));
};

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);

  const corsOptions: CorsOptions = {
    origin: corsOrigin,
    credentials: true, // Allow cookies and auth headers
  };
  app.enableCors(corsOptions);
  app.useWebSocketAdapter(new WsAdapter(app));

  app.setGlobalPrefix(API_PREFIX);
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(new ApiValidationPipe());
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalInterceptors(new HttpMetricsInterceptor());
  app.enableShutdownHooks();

  // Enable proxy trust so Express reads real client IPs from X-Forwarded-For.
  // Production: TRUST_PROXY=2 (Cloudflare → Traefik → Express). Without this,
  // req.ip is always the last proxy's IP and rate limiting buckets everyone together.
  if (CONFIG.app.trustProxy > 0) {
    app.getHttpAdapter().getInstance().set('trust proxy', CONFIG.app.trustProxy);
  }

  // Swagger docs — scoped to public API only
  const swaggerConfig = new DocumentBuilder()
    .setTitle('Qualty Public API')
    .setDescription('Read-only API for cached token scan results')
    .setVersion('2.0')
    .build();
  const swaggerDocument = SwaggerModule.createDocument(app, swaggerConfig, { include: [PublicApiModule] });
  SwaggerModule.setup('docs/api', app, swaggerDocument);

  // Safety net: force-exit if graceful shutdown stalls. BullMQ's blocking
  // connections (BZPOPMIN) can hang during quit(), and ioredis internals can
  // leave timers alive. This guarantees the process dies within 5 seconds of
  // a signal, preventing zombie processes in watch mode.
  const forceExit = (signal: string): void => {
    setTimeout(() => {
      console.warn(`[Server] Graceful shutdown timed out after ${signal}, forcing exit`);
      process.exit(1);
    }, 5000).unref(); // .unref() so the timer alone doesn't keep the event loop alive
  };
  process.on('SIGTERM', () => forceExit('SIGTERM'));
  process.on('SIGINT', () => forceExit('SIGINT'));

  // Run Drizzle migrations on startup if configured (replaces TypeORM migrationsRun)
  if (CONFIG.db.runMigrations) {
    const { migrate } = await import('drizzle-orm/node-postgres/migrator');
    const db = app.get<DrizzleDB>(DRIZZLE_DB);
    console.log('[Server] Running database migrations...');
    await migrate(db, { migrationsFolder: './drizzle' });
    console.log('[Server] Migrations complete');
  }

  await app.listen(PORT);
  console.log(`[Server] Running on http://localhost:${PORT}/${API_PREFIX}`);

  if (CLIENT_DOMAIN) console.log(`[Server] CORS enabled for: localhost (any port) + ${CLIENT_DOMAIN}`);
  else console.log(`[Server] CORS enabled for: localhost (any port) only`);
}

bootstrap().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[Server] Failed to bootstrap: ${message}`);
  process.exit(1);
});
