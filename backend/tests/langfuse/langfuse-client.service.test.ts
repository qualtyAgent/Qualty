import { Langfuse } from 'langfuse';

// ── CONFIG mock ──
// The config object lives inside the jest.mock factory so it's available
// when the module is first loaded (jest.mock is hoisted above imports).
// Tests access the shared object via jest.requireMock() in beforeEach.
jest.mock('../../src/config', () => {
  const langfuse = {
    secretKey: undefined as string | undefined,
    publicKey: undefined as string | undefined,
    baseUrl: 'https://cloud.langfuse.com',
    sampleRate: undefined as number | undefined,
    environment: 'test',
    release: '1.0.0',
  };
  return { CONFIG: { langfuse } };
});

import { LangfuseClientService } from '../../src/infrastructure/langfuse/langfuse-client.service';

// ── net.createConnection mock ──
// Controls the port reachability check for localhost base URLs.
const mockSocket = {
  once: jest.fn(),
  destroy: jest.fn(),
};

jest.mock('net', () => ({
  createConnection: jest.fn(() => mockSocket),
  // Re-export Socket type so the import in the service doesn't break
  Socket: class {},
}));

describe('LangfuseClientService', () => {
  /** The shared config object from the jest.mock factory. Mutated per-test. */
  let cfg: {
    secretKey?: string;
    publicKey?: string;
    baseUrl: string;
    sampleRate?: number;
    environment: string;
    release: string;
  };
  let service: LangfuseClientService;

  beforeEach(() => {
    cfg = jest.requireMock<{ CONFIG: { langfuse: typeof cfg } }>('../../src/config').CONFIG.langfuse;
    // Reset mock config to defaults
    cfg.secretKey = undefined;
    cfg.publicKey = undefined;
    cfg.baseUrl = 'https://cloud.langfuse.com';
    cfg.sampleRate = undefined;
    cfg.environment = 'test';
    cfg.release = '1.0.0';
    service = new LangfuseClientService();
    // Reset socket mock
    mockSocket.once.mockReset();
    mockSocket.destroy.mockReset();
  });

  // ── getClient ──

  describe('getClient', () => {
    it('returns null before onModuleInit', () => {
      expect(service.getClient()).toBeNull();
    });

    it('returns null when keys are missing', async () => {
      await service.onModuleInit();
      expect(service.getClient()).toBeNull();
    });

    it('returns the Langfuse client when keys are configured', async () => {
      cfg.secretKey = 'sk-lf-test';
      cfg.publicKey = 'pk-lf-test';

      await service.onModuleInit();

      const client = service.getClient();
      expect(client).toBeInstanceOf(Langfuse);
    });
  });

  // ── onModuleInit ──

  describe('onModuleInit', () => {
    it('skips client creation when secretKey is missing', async () => {
      cfg.publicKey = 'pk-lf-test';
      await service.onModuleInit();
      expect(service.getClient()).toBeNull();
    });

    it('skips client creation when publicKey is missing', async () => {
      cfg.secretKey = 'sk-lf-test';
      await service.onModuleInit();
      expect(service.getClient()).toBeNull();
    });

    it('creates client with correct options including sampleRate', async () => {
      cfg.secretKey = 'sk-lf-test';
      cfg.publicKey = 'pk-lf-test';
      cfg.sampleRate = 0.5;

      await service.onModuleInit();

      const client = service.getClient() as Langfuse & { _options: Record<string, unknown> };
      expect(client._options).toMatchObject({
        secretKey: 'sk-lf-test',
        publicKey: 'pk-lf-test',
        baseUrl: 'https://cloud.langfuse.com',
        environment: 'test',
        release: '1.0.0',
        sampleRate: 0.5,
      });
    });

    it('omits sampleRate from options when undefined', async () => {
      cfg.secretKey = 'sk-lf-test';
      cfg.publicKey = 'pk-lf-test';

      await service.onModuleInit();

      const client = service.getClient() as Langfuse & { _options: Record<string, unknown> };
      expect(client._options).not.toHaveProperty('sampleRate');
    });

    it('skips port check for remote (non-localhost) base URLs', async () => {
      cfg.secretKey = 'sk-lf-test';
      cfg.publicKey = 'pk-lf-test';
      cfg.baseUrl = 'https://cloud.langfuse.com';

      await service.onModuleInit();

      // createConnection should not have been called
      const { createConnection } = jest.requireMock('net');
      expect(createConnection).not.toHaveBeenCalled();
    });

    it('checks port reachability for localhost base URL and succeeds when reachable', async () => {
      cfg.secretKey = 'sk-lf-test';
      cfg.publicKey = 'pk-lf-test';
      cfg.baseUrl = 'http://localhost:3002';

      // Simulate successful TCP connect
      mockSocket.once.mockImplementation((event: string, cb: () => void) => {
        if (event === 'connect') setTimeout(cb, 0);
      });

      await service.onModuleInit();

      expect(service.getClient()).toBeInstanceOf(Langfuse);
    });

    it('throws when localhost port is unreachable (error event)', async () => {
      cfg.secretKey = 'sk-lf-test';
      cfg.publicKey = 'pk-lf-test';
      cfg.baseUrl = 'http://localhost:3002';

      // Simulate ECONNREFUSED — 'error' fires
      mockSocket.once.mockImplementation((event: string, cb: () => void) => {
        if (event === 'error') setTimeout(cb, 0);
      });

      await expect(service.onModuleInit()).rejects.toThrow('Cannot reach http://localhost:3002');
    });

    it('throws when localhost port times out', async () => {
      cfg.secretKey = 'sk-lf-test';
      cfg.publicKey = 'pk-lf-test';
      cfg.baseUrl = 'http://127.0.0.1:3002';

      // Simulate timeout
      mockSocket.once.mockImplementation((event: string, cb: () => void) => {
        if (event === 'timeout') setTimeout(cb, 0);
      });

      await expect(service.onModuleInit()).rejects.toThrow('Cannot reach http://127.0.0.1:3002');
    });

    it('uses port 443 for https URLs without explicit port', async () => {
      cfg.secretKey = 'sk-lf-test';
      cfg.publicKey = 'pk-lf-test';
      cfg.baseUrl = 'https://localhost';

      mockSocket.once.mockImplementation((event: string, cb: () => void) => {
        if (event === 'connect') setTimeout(cb, 0);
      });

      await service.onModuleInit();

      const { createConnection } = jest.requireMock('net');
      expect(createConnection).toHaveBeenCalledWith(
        expect.objectContaining({
          host: 'localhost',
          port: 443,
        }),
      );
    });

    it('uses port 80 for http URLs without explicit port', async () => {
      cfg.secretKey = 'sk-lf-test';
      cfg.publicKey = 'pk-lf-test';
      cfg.baseUrl = 'http://localhost';

      mockSocket.once.mockImplementation((event: string, cb: () => void) => {
        if (event === 'connect') setTimeout(cb, 0);
      });

      await service.onModuleInit();

      const { createConnection } = jest.requireMock('net');
      expect(createConnection).toHaveBeenCalledWith(
        expect.objectContaining({
          host: 'localhost',
          port: 80,
        }),
      );
    });
  });

  // ── onModuleDestroy ──

  describe('onModuleDestroy', () => {
    it('does nothing when client is null', async () => {
      // No init — client is null
      await expect(service.onModuleDestroy()).resolves.toBeUndefined();
    });

    it('calls shutdownAsync on the client', async () => {
      cfg.secretKey = 'sk-lf-test';
      cfg.publicKey = 'pk-lf-test';
      await service.onModuleInit();

      const client = service.getClient()!;
      const shutdownSpy = jest.spyOn(client, 'shutdownAsync');

      await service.onModuleDestroy();
      expect(shutdownSpy).toHaveBeenCalled();
    });

    it('swallows errors from shutdownAsync', async () => {
      cfg.secretKey = 'sk-lf-test';
      cfg.publicKey = 'pk-lf-test';
      await service.onModuleInit();

      const client = service.getClient()!;
      jest.spyOn(client, 'shutdownAsync').mockRejectedValue(new Error('network down'));

      // Should not throw
      await expect(service.onModuleDestroy()).resolves.toBeUndefined();
    });
  });
});
