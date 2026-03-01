import { withTiming } from '../../src/utils/timing';

// Suppress console.log during tests — withTiming logs timing to console
beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('withTiming()', () => {
  test('returns the result of the wrapped function', async () => {
    const result = await withTiming('test_op', async () => 42);
    expect(result).toBe(42);
  });

  test('logs timing to console with [Timing] prefix', async () => {
    await withTiming('my_stage', async () => 'done');
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('[Timing] my_stage:'));
  });

  test('calls sendLog with label when both are provided', async () => {
    const sendLog = jest.fn();
    await withTiming('op', async () => 'ok', { sendLog, label: 'Fetched data' });
    expect(sendLog).toHaveBeenCalledWith(expect.stringMatching(/^Fetched data \(\d+m?s\)$/));
  });

  test('does not call sendLog when label is missing', async () => {
    const sendLog = jest.fn();
    await withTiming('op', async () => 'ok', { sendLog });
    expect(sendLog).not.toHaveBeenCalled();
  });

  test('does not call sendLog when sendLog is missing', async () => {
    // Should not throw even though label is provided but sendLog is not
    await withTiming('op', async () => 'ok', { label: 'Test' });
    // No assertion needed — we just verify it doesn't throw
  });

  test('propagates errors from fn()', async () => {
    await expect(
      withTiming('failing', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    // Console.log still called in the finally block
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('[Timing] failing:'));
  });

  test('rejects with timeout error when timeoutMs exceeded', async () => {
    await expect(
      withTiming(
        'slow_op',
        // Operation that takes way longer than the timeout.
        // .unref() tells Node not to keep the event loop alive for this timer,
        // preventing a "worker failed to exit gracefully" warning in Jest.
        () => new Promise((resolve) => setTimeout(resolve, 5000).unref()),
        { timeoutMs: 10 },
      ),
    ).rejects.toThrow('slow_op timed out after 10ms');
  });

  test('passes AbortSignal to fn when timeoutMs is set', async () => {
    let receivedSignal: AbortSignal | undefined;

    await withTiming(
      'signal_test',
      async (signal) => {
        receivedSignal = signal;
        return 'done';
      },
      { timeoutMs: 5000 },
    );

    expect(receivedSignal).toBeInstanceOf(AbortSignal);
  });

  test('formats duration as seconds when >= 1000ms', async () => {
    // Mock performance.now to simulate a 1.5-second duration
    const perfSpy = jest.spyOn(performance, 'now');
    perfSpy.mockReturnValueOnce(0).mockReturnValueOnce(1500);

    await withTiming('slow_stage', async () => 'result');

    expect(console.log).toHaveBeenCalledWith('[Timing] slow_stage: 1.5s');
  });

  test('clears timeout when fn resolves before timeout', async () => {
    // If the timeout wasn't cleared, the test would hang or the abort
    // would fire — but since fn resolves quickly, the timeout is cleaned up
    const result = await withTiming('fast_op', async () => 'quick', { timeoutMs: 5000 });
    expect(result).toBe('quick');
  });
});
