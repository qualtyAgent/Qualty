/**
 * Global test setup — runs once per worker before any test suite.
 *
 * Silences noisy logs that clutter test output:
 * - NestJS Logger (service logs like "Loaded 7 font files...")
 * - dotenv injection notices ("injecting env (32) from .env")
 */
import { Logger } from '@nestjs/common';

// Disable NestJS Logger output entirely during tests.
// Services create Logger instances (e.g. `new Logger(ReportImageService.name)`),
// and those instances call console.log/warn under the hood. This silences them.
Logger.overrideLogger(false);

// Suppress dotenv's "injecting env" console.log notices.
// dotenv v17 logs to stdout on every config() call — in tests this repeats
// per worker and adds noise. Setting DOTENV_CONFIG_QUIET before any import
// of load-env.ts (or config.ts) prevents this.
process.env.DOTENV_CONFIG_QUIET = 'true';

// Set a test internal secret so MonitorService.onModuleInit() doesn't throw.
// The real secret comes from .env / .env.local — tests need a non-empty value.
process.env.MONITOR_INTERNAL_SECRET ??= 'test-secret';
