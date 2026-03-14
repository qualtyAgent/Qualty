---
globs: "backend/**"
---

# Backend Testing Conventions

Jest 30 + ts-jest. Tests live in `backend/tests/` with pattern `**/*.test.ts`, structured to mirror source modules (`tests/token/`, `tests/claim/`, `tests/verification/`, `tests/queue/`, `tests/llm/`, `tests/twitter-agent/`, `tests/verification-pipeline/`, `tests/browser-agent/`, `tests/utils/`, `tests/http-metrics/`). Global setup in `backend/tests/setup.ts` silences NestJS Logger and dotenv notices.

**Run only targeted tests** — don't run the full test suite (`npm test` / `npm run test:coverage:backend`). Run only the specific test files for the code that changed (e.g. `npx jest tests/token/token.service.test.ts --coverage`). The full suite overwhelms the laptop.

## Coverage

V8 provider (`coverageProvider: 'v8'` in `jest.config.ts`). V8 measures coverage at the engine level, so TypeORM decorator arrow callbacks don't show up as uncovered lines. Target: 100% line coverage, ~99%+ branch coverage on all non-excluded files. Excluded: browser-agent, browser runtime, infrastructure lifecycle (DynamoDB, Valkey, Langfuse), NestJS wiring (module files, controllers, DTOs, barrel index files), config, types.

## Test Patterns

- **No dead branches:** Don't write defensive fallbacks that can never trigger (e.g. `?? defaultValue` when the left side is always defined, `Promise.allSettled` when the promises never reject). Dead code creates false confidence and noise in coverage reports.
- **Always use mock factories for test data** — never construct bare objects (`{ address: '...', symbol: '...' }`) inline in tests. Add or use a factory function in `backend/tests/mocks/factories.ts` instead. Factories give one place to update when a type's fields change, instead of hunting through every test file. Existing factories: `mockToken`, `mockVerificationEntity`, etc. for data objects, and `createMockTokenService`, `createMockVerificationService`, etc. for service stubs.
- For services with DI, construct with mocks directly (`new Service(mockRepo as any)`) — no NestJS testing module needed. NestJS parameter decorators (`@InjectRepository`, `@InjectQueue`) are just metadata and don't affect constructor behavior. Use the shared `createMock*Service` factories from `factories.ts` instead of duplicating stubs per test file.
- Entity conversion methods are pure functions — test directly with `Object.assign(new Entity(), { ... })`.
- **Timers in tests:** When a test calls `onModuleInit()` or anything that creates `setInterval`/`setTimeout`, clean up in `afterEach` (e.g. `service.onModuleDestroy()`). Use `jest.useFakeTimers()` for timer-dependent tests. Use `.unref()` on timers that would otherwise keep Node alive after the test.
- Zod schemas validate at external API boundaries (e.g. SocialData responses) — return `null` on validation failure.
