import axios from 'axios';

import { SolPriceService } from '../../src/monitor/sol-price.service';

jest.mock('axios');

describe('SolPriceService', () => {
  const mockedAxios = jest.mocked(axios);
  let service: SolPriceService;

  beforeEach(() => {
    service = new SolPriceService();
    mockedAxios.get.mockReset();
  });

  afterEach(async () => {
    await service.onModuleDestroy();
  });

  it('returns null before first fetch', () => {
    expect(service.getPrice()).toBeNull();
  });

  it('fetches and caches SOL price on init', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: { price: '140.50' } });

    await service.onModuleInit();

    expect(service.getPrice()).toBe(140.5);
  });

  it('keeps last known price on fetch failure', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: { price: '100.00' } });
    await service.onModuleInit();

    mockedAxios.get.mockRejectedValueOnce(new Error('network error'));
    // Trigger a manual refresh by advancing timers
    jest.useFakeTimers();
    jest.advanceTimersByTime(30_000);
    jest.useRealTimers();

    expect(service.getPrice()).toBe(100);
  });

  it('returns null when Binance response fails Zod validation', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: { invalid: true } });

    await service.onModuleInit();

    expect(service.getPrice()).toBeNull();
  });

  it('returns null when price string is not a valid number', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: { price: 'not-a-number' } });

    await service.onModuleInit();

    expect(service.getPrice()).toBeNull();
  });

  it('returns null when price is zero', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: { price: '0' } });

    await service.onModuleInit();

    expect(service.getPrice()).toBeNull();
  });

  it('returns null when price is negative', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: { price: '-50' } });

    await service.onModuleInit();

    expect(service.getPrice()).toBeNull();
  });

  it('handles network errors gracefully', async () => {
    mockedAxios.get.mockRejectedValueOnce(new Error('timeout'));

    await service.onModuleInit();

    expect(service.getPrice()).toBeNull();
  });

  it('clears refresh timer on destroy', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: { price: '140' } });
    await service.onModuleInit();

    await service.onModuleDestroy();

    // Calling destroy again should be safe (no double-clear errors)
    await service.onModuleDestroy();
  });

  it('does not start when monitor is disabled', async () => {
    const { CONFIG } = await import('../../src/config');
    const original = CONFIG.monitor.enabled;
    CONFIG.monitor.enabled = false;

    await service.onModuleInit();

    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(service.getPrice()).toBeNull();

    CONFIG.monitor.enabled = original;
  });

  it('handles non-Error exception gracefully', async () => {
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    mockedAxios.get.mockRejectedValueOnce('raw string error');

    await service.onModuleInit();

    expect(service.getPrice()).toBeNull();
  });
});
