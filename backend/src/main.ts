import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';
import dotenv from 'dotenv';

import { AppModule } from './app.module';
import { ApiValidationPipe } from './utils/api-validation.pipe';
import { GlobalExceptionFilter } from './utils/global-exception.filter';

dotenv.config();

const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
const API_PREFIX = 'api/v1';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalPipes(new ApiValidationPipe());
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.enableShutdownHooks();
  await app.listen(PORT);
  console.log(`[Server] Running on http://localhost:${PORT}/${API_PREFIX}`);
}

bootstrap().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[Server] Failed to bootstrap: ${message}`);
  process.exit(1);
});
