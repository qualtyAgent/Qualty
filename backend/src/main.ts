import 'reflect-metadata';

import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module';
import { CONFIG } from './config';
import { ApiValidationPipe } from './infrastructure/http/api-validation.pipe';
import { GlobalExceptionFilter } from './infrastructure/http/global-exception.filter';
import { HttpMetricsInterceptor } from './infrastructure/http/http-metrics.interceptor';

const { port: PORT, clientDomain: CLIENT_DOMAIN } = CONFIG.app;
const API_PREFIX = 'api/v1';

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

  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalPipes(new ApiValidationPipe());
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalInterceptors(new HttpMetricsInterceptor());
  app.enableShutdownHooks();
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
