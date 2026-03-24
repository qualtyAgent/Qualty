import { formatDurationMs } from '../../src/utils/format';

describe('formatDurationMs', () => {
  it('formats sub-minute durations in seconds', () => {
    expect(formatDurationMs(1500)).toBe('1.5s');
    expect(formatDurationMs(0)).toBe('0.0s');
    expect(formatDurationMs(59999)).toBe('60.0s');
  });

  it('formats durations >= 60s as minutes + seconds', () => {
    expect(formatDurationMs(60000)).toBe('1m 0s');
    expect(formatDurationMs(65000)).toBe('1m 5s');
    expect(formatDurationMs(3723000)).toBe('62m 3s');
  });
});
