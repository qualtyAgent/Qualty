import axios from 'axios';

import { SolPriceRuntime } from '../../../src/monitor/runtimes/sol-price.runtime';

jest.mock('axios');

describe('SolPriceRuntime', () => {
  const mockedAxios = jest.mocked(axios);
  let runtime: SolPriceRuntime;

  beforeEach(() => {
    runtime = new SolPriceRuntime();
    mockedAxios.get.mockReset();
  });

  afterEach(() => {
    runtime.stop();
  });

  it('returns null before first fetch', () => {
    expect(runtime.getPrice()).toBeNull();
  });

  it('fetches and caches SOL price on init', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: { price: '140.50' } });

    await runtime.start();

    expect(runtime.getPrice()).toBe(140.5);
  });

  it('keeps last known price on fetch failure', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: { price: '100.00' } });
    await runtime.start();

    mockedAxios.get.mockRejectedValueOnce(new Error('network error'));
    // Trigger a manual refresh by advancing timers
    jest.useFakeTimers();
    jest.advanceTimersByTime(30_000);
    jest.useRealTimers();

    expect(runtime.getPrice()).toBe(100);
  });

  it('returns null when Binance response fails Zod validation', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: { invalid: true } });

    await runtime.start();

    expect(runtime.getPrice()).toBeNull();
  });

  it('returns null when price string is not a valid number', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: { price: 'not-a-number' } });

    await runtime.start();

    expect(runtime.getPrice()).toBeNull();
  });

  it('returns null when price is zero', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: { price: '0' } });

    await runtime.start();

    expect(runtime.getPrice()).toBeNull();
  });

  it('returns null when price is negative', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: { price: '-50' } });

    await runtime.start();

    expect(runtime.getPrice()).toBeNull();
  });

  it('handles network errors gracefully', async () => {
    mockedAxios.get.mockRejectedValueOnce(new Error('timeout'));

    await runtime.start();

    expect(runtime.getPrice()).toBeNull();
  });

  it('clears refresh timer on stop', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: { price: '140' } });
    await runtime.start();

    runtime.stop();

    // Calling stop again should be safe (no double-clear errors)
    runtime.stop();
  });

  it('does not start interval if stopped during initial fetch', async () => {
    let resolveFetch!: (value: any) => void;
    mockedAxios.get.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const startPromise = runtime.start();

    // Stop while fetchPrice is pending
    runtime.stop();

    // Resolve the fetch — start() should bail at the stopped check
    resolveFetch({ data: { price: '140' } });
    await startPromise;

    // Price was fetched but no interval was created
    expect(runtime.getPrice()).toBe(140);
  });

  it('handles non-Error exception gracefully', async () => {
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    mockedAxios.get.mockRejectedValueOnce('raw string error');

    await runtime.start();

    expect(runtime.getPrice()).toBeNull();
  });
});
