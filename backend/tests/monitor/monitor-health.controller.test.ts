import { MonitorHealthController } from '../../src/monitor/monitor-health.controller';

const createMocks = () => {
  const pumpPortalService = {
    getConnectionStatus: jest.fn().mockReturnValue('connected' as const),
    getIdleSeconds: jest.fn().mockReturnValue(0),
  };

  const db = {
    execute: jest.fn().mockResolvedValue(undefined),
  };

  const valkey = {
    client: {
      ping: jest.fn().mockResolvedValue('PONG'),
    },
  };

  const controller = new MonitorHealthController(pumpPortalService as any, db as any, valkey as any);

  return { controller, pumpPortalService, db, valkey };
};

describe('MonitorHealthController', () => {
  describe('check()', () => {
    it('returns status ok and uptime', () => {
      const { controller } = createMocks();

      const result = controller.check();

      expect(result.status).toBe('ok');
      expect(typeof result.uptime).toBe('number');
      expect(result.uptime).toBeGreaterThanOrEqual(0);
    });
  });

  describe('readiness()', () => {
    it('returns all healthy when everything is connected', async () => {
      const { controller } = createMocks();

      const result = await controller.readiness();

      expect(result).toEqual({
        pumpPortal: 'connected',
        pumpPortalIdleSeconds: 0,
        db: 'ok',
        valkey: 'ok',
      });
    });

    it('returns pumpPortal status from service', async () => {
      const { controller, pumpPortalService } = createMocks();
      pumpPortalService.getConnectionStatus.mockReturnValue('reconnecting');

      const result = await controller.readiness();

      expect(result.pumpPortal).toBe('reconnecting');
    });

    it('returns db error when DB query fails', async () => {
      const { controller, db } = createMocks();
      db.execute.mockRejectedValue(new Error('connection refused'));

      const result = await controller.readiness();

      expect(result.db).toBe('error');
      expect(result.valkey).toBe('ok');
    });

    it('returns valkey error when ping fails', async () => {
      const { controller, valkey } = createMocks();
      valkey.client.ping.mockRejectedValue(new Error('ECONNREFUSED'));

      const result = await controller.readiness();

      expect(result.db).toBe('ok');
      expect(result.valkey).toBe('error');
    });

    it('returns both errors when both services are down', async () => {
      const { controller, db, valkey } = createMocks();
      db.execute.mockRejectedValue(new Error('db down'));
      valkey.client.ping.mockRejectedValue(new Error('valkey down'));

      const result = await controller.readiness();

      expect(result.db).toBe('error');
      expect(result.valkey).toBe('error');
    });

    it('returns db error when query times out', async () => {
      const { controller, db } = createMocks();
      db.execute.mockImplementation(() => new Promise(() => {}));

      const result = await controller.readiness();

      expect(result.db).toBe('error');
    }, 10_000);

    it('returns valkey error when ping times out', async () => {
      const { controller, valkey } = createMocks();
      valkey.client.ping.mockImplementation(() => new Promise(() => {}));

      const result = await controller.readiness();

      expect(result.valkey).toBe('error');
    }, 10_000);
  });
});
