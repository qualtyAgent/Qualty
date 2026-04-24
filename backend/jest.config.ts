import type { Config } from 'jest';

const config: Config = {
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  // Silence NestJS Logger and dotenv notices during tests
  setupFiles: ['<rootDir>/tests/setup.ts'],
  testMatch: ['**/*.test.ts'],
  transform: {
    '^.+\\.ts$': [
      '@swc/jest',
      {
        jsc: {
          parser: { syntax: 'typescript', decorators: true },
          transform: { legacyDecorator: true, decoratorMetadata: true },
          target: 'es2022',
        },
      },
    ],
    // uuid@14 ships as pure ESM; bullmq imports it transitively, so swc
    // needs to transpile its .js entry for Jest's CJS loader.
    '^.+\\.js$': [
      '@swc/jest',
      {
        jsc: { parser: { syntax: 'ecmascript' }, target: 'es2022' },
      },
    ],
  },
  transformIgnorePatterns: ['node_modules/(?!(uuid)/)'],

  coverageProvider: 'v8',
  // Mock langfuse — the real package uses dynamic import() in langfuse-core,
  // which crashes Jest's VM on Node.js 24 (ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG).
  moduleNameMapper: {
    '^langfuse$': '<rootDir>/tests/mocks/langfuse.ts',
  },

  // Coverage — which source files to measure.
  // Excludes: browser-agent, twitter-agent, infrastructure lifecycle (DynamoDB, Valkey,
  // Langfuse, browser runtime), NestJS wiring (modules, controllers, validators), and config.
  collectCoverageFrom: [
    'src/**/*.ts',
    // --- Entry points & config ---
    '!src/main.ts',
    '!src/config.ts',
    // --- NestJS wiring (decorators only, no logic) ---
    '!src/app.module.ts',
    '!src/controllers/**',
    '!src/validators/**',
    // --- Types (interfaces only, no runtime code) ---
    '!src/types/**',
    // --- Database schema declarations, migrations & config ---
    '!src/infrastructure/persistence/migrations/**',
    '!src/infrastructure/persistence/schema.ts',
    '!src/infrastructure/persistence/drizzle.provider.ts',
    '!src/infrastructure/persistence/drizzle.inject.ts',
    '!src/infrastructure/persistence/persistence.module.ts',
    // Schema files (table declarations, no logic)
    '!src/token/token.schema.ts',
    '!src/claim/claim.schema.ts',
    '!src/claim/claim-verdict.schema.ts',
    '!src/verification/verification.schema.ts',
    '!src/sprinter/sprint.schema.ts',
    '!src/monitor-infrastructure/monitored-token.schema.ts',
    '!src/monitor-infrastructure/monitor-daily-stats.schema.ts',
    // --- External service lifecycle (DynamoDB, Valkey, Langfuse, browser) ---
    '!src/infrastructure/dynamodb/**',
    '!src/infrastructure/valkey/**',
    // Queue module wiring + controller (decorators only)
    '!src/queue/queue.module.ts',
    '!src/queue/queue.controller.ts',
    // Queue types (interfaces only)
    '!src/queue/queue.types.ts',
    // --- Metrics infrastructure (prom-client wiring, tested indirectly via normalizer tests) ---
    '!src/infrastructure/metrics/**',
    '!src/infrastructure/http/http-metrics.interceptor.ts',
    // --- Agent packages (browser-agent excluded — has its own complex scheduler) ---
    '!src/services/browser-agent/**',
    '!src/services/browser/**',
    // twitter-agent prompt file (static string, no logic to test)
    '!src/twitter-agent/claim-extraction.prompt.ts',
    // NestJS module wiring (decorators only, no logic)
    '!src/twitter-agent/twitter-agent.module.ts',
    '!src/llm/llm.module.ts',
    // Barrel re-exports (no logic)
    '!src/twitter-agent/index.ts',
    '!src/llm/index.ts',
    '!src/token/index.ts',
    '!src/claim/index.ts',
    '!src/verification/index.ts',
    // NestJS module wiring
    '!src/token/token.module.ts',
    '!src/claim/claim.module.ts',
    '!src/verification/verification.module.ts',
    '!src/verification-pipeline/index.ts',
    // BullMQ processor (infrastructure glue, tested via integration)
    '!src/verification/verification.processor.ts',
    // NestJS module wiring + controller (decorators only)
    '!src/verification-pipeline/verification-pipeline.module.ts',
    '!src/verification-pipeline/verification.controller.ts',
    // DTOs (decorators only)
    '!src/common/address-param.dto.ts',
    // --- Other infra ---
    '!src/utils/load-env.ts',
    '!src/utils/sse-context.ts',
    // Langfuse module wiring + barrel (no logic)
    '!src/infrastructure/langfuse/langfuse.module.ts',
    '!src/infrastructure/langfuse/index.ts',
    // Sprinter crawler (Playwright-dependent, needs integration tests)
    '!src/sprinter/crawl.service.ts',
    // NestJS module wiring
    '!src/sprinter/sprinter.module.ts',
    // Barrel re-exports
    '!src/sprinter/index.ts',
    // Public API module wiring, controllers, types, barrel (decorators/interfaces only)
    '!src/public-api/public-api.module.ts',
    '!src/public-api/public-api.types.ts',
    '!src/public-api/index.ts',
    '!src/public-api/v1/v1.controller.ts',
    '!src/public-api/v2/v2.controller.ts',
    // Monitor module wiring, WebSocket lifecycle, infra services
    '!src/monitor/monitor.module.ts',
    '!src/monitor/pump-portal.service.ts',
    // Monitor API module wiring, WebSocket lifecycle
    '!src/monitor-api/monitor-api.module.ts',
    '!src/monitor-api/monitor.gateway.ts',
    // Monitor entry point + app module (NestJS bootstrap, no logic)
    '!src/monitor-main.ts',
    '!src/monitor-app.module.ts',
    // Monitor-persistence module wiring + barrel
    '!src/monitor-infrastructure/monitor-infrastructure.module.ts',
    '!src/monitor-infrastructure/index.ts',
    // Barrel re-exports
    '!src/monitor/index.ts',
    '!src/monitor-api/index.ts',
  ],
  coverageDirectory: 'coverage',
};

export default config;
