import { LangfuseClientService } from '../../../src/infrastructure/langfuse/langfuse-client.service';

// ====================================================================
// Module mocks — jest.mock calls are hoisted above variable declarations,
// so we use a getter pattern: the mock factory returns an object whose
// properties we mutate in beforeEach / individual tests.
// ====================================================================

// The CONFIG object that the service reads at runtime.
// Each test mutates .langfuse properties before calling onModuleInit().
const langfuseConfig = {
  secretKey: undefined as string | undefined,
  publicKey: undefined as string | undefined,
  baseUrl: 'http://localhost:3002',
  sampleRate: undefined as number | undefined,
  environment: 'test',
  release: '1.0.0',
};

jest.mock('../../../src/config', () => ({
  get CONFIG() {
    return { langfuse: langfuseConfig };
  },
}));

// Mock the net module — returns a fake socket we can control via event callbacks.
const mockSocket = {
  once: jest.fn(),
  destroy: jest.fn(),
};
jest.mock('net', () => ({
  ...jest.requireActual('net'),
  createConnection: jest.fn(() => mockSocket),
}));

// ====================================================================
// LangfuseClientService tests
// ====================================================================

describe('LangfuseClientService', () => {
  let service: LangfuseClientService;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSocket.once.mockReset();
    mockSocket.destroy.mockReset();

    // Reset config to disabled by default (no keys)
    langfuseConfig.secretKey = undefined;
    langfuseConfig.publicKey = undefined;
    langfuseConfig.baseUrl = 'http://localhost:3002';
    langfuseConfig.sampleRate = undefined;

    service = new LangfuseClientService();
  });

  // ── getClient() ─────────────────────────────────────────────────

  describe('getClient()', () => {
    test('returns null before onModuleInit', () => {
      expect(service.getClient()).toBeNull();
    });

    test('returns null when keys are missing', async () => {
      await service.onModuleInit();

      expect(service.getClient()).toBeNull();
    });

    test('returns Langfuse client when keys are configured', async () => {
      langfuseConfig.secretKey = 'sk-test';
      langfuseConfig.publicKey = 'pk-test';
      // Use a remote URL to skip the port reachability check
      langfuseConfig.baseUrl = 'https://cloud.langfuse.com';

      await service.onModuleInit();

      expect(service.getClient()).not.toBeNull();
    });
  });

  // ── onModuleInit() ──────────────────────────────────────────────

  describe('onModuleInit()', () => {
    test('skips client creation when secretKey is missing', async () => {
      langfuseConfig.publicKey = 'pk-test';

      await service.onModuleInit();

      expect(service.getClient()).toBeNull();
    });

    test('skips client creation when publicKey is missing', async () => {
      langfuseConfig.secretKey = 'sk-test';

      await service.onModuleInit();

      expect(service.getClient()).toBeNull();
    });

    test('creates client with remote URL without port check', async () => {
      langfuseConfig.secretKey = 'sk-test';
      langfuseConfig.publicKey = 'pk-test';
      langfuseConfig.baseUrl = 'https://cloud.langfuse.com';

      await service.onModuleInit();

      expect(service.getClient()).not.toBeNull();
      // Should NOT have attempted a TCP connection for remote URLs
      const { createConnection } = require('net');
      expect(createConnection).not.toHaveBeenCalled();
    });

    test('passes sampleRate to Langfuse when configured', async () => {
      langfuseConfig.secretKey = 'sk-test';
      langfuseConfig.publicKey = 'pk-test';
      langfuseConfig.baseUrl = 'https://cloud.langfuse.com';
      langfuseConfig.sampleRate = 0.5;

      await service.onModuleInit();

      const client = service.getClient()!;
      expect(client).not.toBeNull();
      // The mock Langfuse stores options — verify sampleRate was passed
      expect((client as any)._options.sampleRate).toBe(0.5);
    });

    test('checks localhost port reachability and succeeds when port is open', async () => {
      langfuseConfig.secretKey = 'sk-test';
      langfuseConfig.publicKey = 'pk-test';
      langfuseConfig.baseUrl = 'http://localhost:3002';

      // Simulate successful TCP connection — when `once('connect')` is registered,
      // immediately invoke its callback to simulate the port being open.
      mockSocket.once.mockImplementation((event: string, cb: () => void) => {
        if (event === 'connect') cb();
      });

      await service.onModuleInit();

      expect(service.getClient()).not.toBeNull();
      expect(mockSocket.destroy).toHaveBeenCalled();
    });

    test('throws when localhost port is unreachable', async () => {
      langfuseConfig.secretKey = 'sk-test';
      langfuseConfig.publicKey = 'pk-test';
      langfuseConfig.baseUrl = 'http://localhost:3002';

      // Simulate connection error — invoke the 'error' callback
      mockSocket.once.mockImplementation((event: string, cb: () => void) => {
        if (event === 'error') cb();
      });

      await expect(service.onModuleInit()).rejects.toThrow('Cannot reach');
    });

    test('defaults to port 80 for http localhost URL without explicit port', async () => {
      langfuseConfig.secretKey = 'sk-test';
      langfuseConfig.publicKey = 'pk-test';
      langfuseConfig.baseUrl = 'http://localhost';

      // Simulate successful connection
      mockSocket.once.mockImplementation((event: string, cb: () => void) => {
        if (event === 'connect') cb();
      });

      await service.onModuleInit();

      // createConnection should be called with port 80 (default for http)
      const { createConnection } = require('net');
      expect(createConnection).toHaveBeenCalledWith(expect.objectContaining({ host: 'localhost', port: 80 }));
    });

    test('defaults to port 443 for https localhost URL without explicit port', async () => {
      langfuseConfig.secretKey = 'sk-test';
      langfuseConfig.publicKey = 'pk-test';
      langfuseConfig.baseUrl = 'https://localhost';

      // Simulate successful connection
      mockSocket.once.mockImplementation((event: string, cb: () => void) => {
        if (event === 'connect') cb();
      });

      await service.onModuleInit();

      // createConnection should be called with port 443 (default for https)
      const { createConnection } = require('net');
      expect(createConnection).toHaveBeenCalledWith(expect.objectContaining({ host: 'localhost', port: 443 }));
    });

    test('throws when localhost port check times out', async () => {
      langfuseConfig.secretKey = 'sk-test';
      langfuseConfig.publicKey = 'pk-test';
      langfuseConfig.baseUrl = 'http://127.0.0.1:3002';

      // Simulate socket timeout — invoke the 'timeout' callback
      mockSocket.once.mockImplementation((event: string, cb: () => void) => {
        if (event === 'timeout') cb();
      });

      await expect(service.onModuleInit()).rejects.toThrow('Cannot reach');
    });
  });

  // ── onModuleDestroy() ───────────────────────────────────────────

  describe('onModuleDestroy()', () => {
    test('no-ops when no client was created', async () => {
      await service.onModuleInit();

      // Should not throw
      await service.onModuleDestroy();
    });

    test('flushes events on shutdown when client exists', async () => {
      langfuseConfig.secretKey = 'sk-test';
      langfuseConfig.publicKey = 'pk-test';
      langfuseConfig.baseUrl = 'https://cloud.langfuse.com';
      await service.onModuleInit();

      const client = service.getClient()!;
      const shutdownSpy = jest.spyOn(client, 'shutdownAsync');

      await service.onModuleDestroy();

      expect(shutdownSpy).toHaveBeenCalled();
    });

    test('swallows errors from shutdownAsync', async () => {
      langfuseConfig.secretKey = 'sk-test';
      langfuseConfig.publicKey = 'pk-test';
      langfuseConfig.baseUrl = 'https://cloud.langfuse.com';
      await service.onModuleInit();

      const client = service.getClient()!;
      jest.spyOn(client, 'shutdownAsync').mockRejectedValue(new Error('flush failed'));

      // Should not throw despite the error
      await expect(service.onModuleDestroy()).resolves.toBeUndefined();
    });
  });
});
