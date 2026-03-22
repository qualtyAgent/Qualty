import { NotFoundException } from '@nestjs/common';

import { SprinterController } from '../../src/sprinter/sprinter.controller';
import { toSprintResult, type SprintWithToken } from '../../src/sprinter/sprint.converters';
import { SprintResult } from '../../src/types/sprinter';
import {
  createMockSprintRepository,
  createMockSprinterService,
  createMockValkeyService,
  mockTokenRow,
  mockToken,
} from '../mocks/factories';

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
  let sprintRepository: ReturnType<typeof createMockSprintRepository>;
  let valkey: ReturnType<typeof createMockValkeyService>;

  beforeEach(() => {
    jest.clearAllMocks();
    capturedSseResult = undefined;

    sprinterService = createMockSprinterService();
    sprintRepository = createMockSprintRepository();
    valkey = createMockValkeyService();

    controller = new SprinterController(sprinterService as any, sprintRepository as any, valkey as any);
  });

  // ============================
  // getStatus()
  // ============================

  describe('getStatus()', () => {
    const params = { address: 'So1anaAddr3ss' };

    test('returns in_progress when Valkey lock exists', async () => {
      valkey.exists.mockResolvedValue(true);

      const result = await controller.getStatus(params as any);

      expect(valkey.exists).toHaveBeenCalledWith('sprint:running:So1anaAddr3ss');
      expect(result).toEqual({ status: 'in_progress' });
      // Should short-circuit — no DB lookup needed
      expect(sprintRepository.findLatestByAddress).not.toHaveBeenCalled();
    });

    test('returns completed with result when cached entity exists', async () => {
      // No Valkey lock (default mock returns false)
      const cachedRow = {
        id: 'cached-uuid',
        checks: [{ type: 'ca', status: 'match', summary: 'CA found' }],
        pagesVisited: ['https://testtoken.com'],
        siteUnreachable: false,
        durationMs: 3000,
        error: null,
        domainCheckResult: { passed: true, domainType: 'custom' },
        token: mockTokenRow(),
        tokenAddress: 'So1anaAddr3ss',
        createdAt: new Date(),
        updatedAt: new Date(),
      } as SprintWithToken;
      sprintRepository.findLatestByAddress.mockResolvedValue(cachedRow);

      const result = await controller.getStatus(params as any);

      expect(sprintRepository.findLatestByAddress).toHaveBeenCalledWith('So1anaAddr3ss');
      expect(result).toEqual({
        status: 'completed',
        result: toSprintResult(cachedRow),
      });
    });

    test('throws NotFoundException when no lock and no cached result', async () => {
      // No Valkey lock (default), no DB result
      sprintRepository.findLatestByAddress.mockResolvedValue(null);

      await expect(controller.getStatus(params as any)).rejects.toThrow(NotFoundException);
    });

    test('prioritizes Valkey lock over cached DB result', async () => {
      // Both Valkey lock and DB result exist — a forced rescan is in progress,
      // so we should report in_progress (not stale cached data)
      valkey.exists.mockResolvedValue(true);

      const result = await controller.getStatus(params as any);

      expect(result).toEqual({ status: 'in_progress' });
      expect(sprintRepository.findLatestByAddress).not.toHaveBeenCalled();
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
