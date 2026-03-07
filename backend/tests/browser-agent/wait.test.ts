import { executeWait, MAX_CUMULATIVE_WAIT_MS, MAX_WAIT_MS } from '../../src/services/browser-agent/tools/wait';

// Minimal VLog mock — only the methods used by wait
const mockVlog = { log: jest.fn(), human: jest.fn(), humanSection: jest.fn(), section: jest.fn() } as any;

describe('executeWait', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
  });
  afterEach(() => jest.useRealTimers());

  test('clamps per-call wait to MAX_WAIT_MS', async () => {
    // Request more than the max — should be clamped to MAX_WAIT_MS
    const promise = executeWait({ ms: 999_999 }, 0, mockVlog);
    // Advance fake timers past the clamped wait duration
    jest.advanceTimersByTime(MAX_WAIT_MS + 100);
    const { result, waitedMs } = await promise;

    expect(waitedMs).toBe(MAX_WAIT_MS);
    expect(result.text).toContain(`Waited ${MAX_WAIT_MS}ms`);
    expect(result.guidanceRequested).toBe(false);
    expect(result.stopRequested).toBeUndefined();
  });

  test('returns immediately when cumulative budget is exhausted', async () => {
    const { result, waitedMs } = await executeWait({ ms: 5000 }, MAX_CUMULATIVE_WAIT_MS, mockVlog);

    expect(waitedMs).toBe(0);
    expect(result.text).toContain('Wait budget exhausted');
  });

  test('clamps to remaining budget when request would exceed cumulative cap', async () => {
    // Already waited 20s, cap is 25s, requesting 10s → should get 5s
    const expectedWait = MAX_CUMULATIVE_WAIT_MS - 20_000;
    const promise = executeWait({ ms: 10_000 }, 20_000, mockVlog);
    jest.advanceTimersByTime(expectedWait + 100);
    const { result, waitedMs } = await promise;

    expect(waitedMs).toBe(expectedWait);
    expect(result.text).toContain(`Waited ${expectedWait}ms`);
  });

  test('handles zero or negative ms gracefully', async () => {
    const { result, waitedMs } = await executeWait({ ms: -100 }, 0, mockVlog);

    expect(waitedMs).toBe(0);
    expect(result.text).toContain('Wait skipped');
  });

  test('handles missing ms parameter gracefully', async () => {
    const { result, waitedMs } = await executeWait({}, 0, mockVlog);

    expect(waitedMs).toBe(0);
    expect(result.text).toContain('Wait skipped');
  });

  test('waits the requested time when within budget', async () => {
    const promise = executeWait({ ms: 500 }, 0, mockVlog);
    jest.advanceTimersByTime(600);
    const { waitedMs } = await promise;

    expect(waitedMs).toBe(500);
  });
});
