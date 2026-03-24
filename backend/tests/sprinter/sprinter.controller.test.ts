import { SprinterController } from '../../src/sprinter/sprinter.controller';
import { SprintResult, SprintStatusResponse } from '../../src/types/sprinter';
import { createMockSprinterService, mockToken } from '../mocks/factories';

// ====================================================================
// Module mocks — mock withSse to capture the callback and invoke it,
// so we can test what the controller passes to sprinterService.run()
// without needing a real Express Response object.
// ====================================================================

/** Captures the sendResult call made inside the withSse callback. */
let capturedSseResult: unknown;

jest.mock('../../src/utils/sse', () => ({
  withSse: jest.fn(
    async (_res: unknown, callback: (stream: { sendResult: (data: unknown) => void }) => Promise<void>) => {
      await callback({
        sendResult: (data: unknown) => {
          capturedSseResult = data;
        },
      });
    },
  ),
}));

describe('SprinterController', () => {
  let controller: SprinterController;
  let sprinterService: ReturnType<typeof createMockSprinterService>;

  beforeEach(() => {
    jest.clearAllMocks();
    capturedSseResult = undefined;

    sprinterService = createMockSprinterService();

    controller = new SprinterController(sprinterService as any);
  });

  // ============================
  // getStatus()
  // ============================

  describe('getStatus()', () => {
    const params = { address: 'So1anaAddr3ss' };

    test('delegates to sprinterService.getStatus()', async () => {
      const expected: SprintStatusResponse = { status: 'in_progress' };
      sprinterService.getStatus.mockResolvedValue(expected);

      const result = await controller.getStatus(params as any);

      expect(sprinterService.getStatus).toHaveBeenCalledWith('So1anaAddr3ss');
      expect(result).toEqual(expected);
    });

    test('returns completed status from service', async () => {
      const expected: SprintStatusResponse = {
        status: 'completed',
        result: {
          checks: [],
          pagesVisited: [],
          durationMs: 1000,
          siteUnreachable: false,
          domainCheckResult: null,
        },
      };
      sprinterService.getStatus.mockResolvedValue(expected);

      const result = await controller.getStatus(params as any);

      expect(result).toEqual(expected);
    });

    test('propagates errors from service', async () => {
      sprinterService.getStatus.mockRejectedValue(new Error('Not found'));

      await expect(controller.getStatus(params as any)).rejects.toThrow('Not found');
    });
  });

  // ============================
  // sprint()
  // ============================

  describe('sprint()', () => {
    const params = { address: 'So1anaAddr3ss' };
    const fakeRes = {} as any;

    /** Builds a minimal SprintResult for testing. */
    const sprintResult: SprintResult = {
      tokenResult: mockToken(),
      domainCheckResult: { passed: true, domainType: 'custom' },
      checks: [{ type: 'ca', status: 'match', summary: 'CA found', expected: 'So1anaAddr3ss', found: 'So1anaAddr3ss' }],
      pagesVisited: ['https://testtoken.com'],
      durationMs: 2500,
      siteUnreachable: false,
    };

    test('passes force=true when query param is "true"', async () => {
      sprinterService.run.mockResolvedValue(sprintResult);

      await controller.sprint(params as any, 'true', fakeRes);

      expect(sprinterService.run).toHaveBeenCalledWith('So1anaAddr3ss', true);
    });

    test('passes force=false when query param is undefined', async () => {
      sprinterService.run.mockResolvedValue(sprintResult);

      await controller.sprint(params as any, undefined, fakeRes);

      expect(sprinterService.run).toHaveBeenCalledWith('So1anaAddr3ss', false);
    });

    test('passes force=false for non-"true" string values', async () => {
      sprinterService.run.mockResolvedValue(sprintResult);

      await controller.sprint(params as any, 'false', fakeRes);

      expect(sprinterService.run).toHaveBeenCalledWith('So1anaAddr3ss', false);
    });

    test('sends service result via SSE sendResult', async () => {
      sprinterService.run.mockResolvedValue(sprintResult);

      await controller.sprint(params as any, undefined, fakeRes);

      expect(capturedSseResult).toEqual(sprintResult);
    });
  });
});
