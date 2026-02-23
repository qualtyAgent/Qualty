import type { Config } from 'jest';

const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  testMatch: ['**/*.test.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json' }],
  },
  // Mock langfuse — the real package uses dynamic import() in langfuse-core,
  // which crashes Jest's VM on Node.js 24 (ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG).
  moduleNameMapper: {
    '^langfuse$': '<rootDir>/tests/mocks/langfuse.ts',
  },
};

export default config;
