import { parseClampedFloat, parseInt, readBoundedFloatEnv, readPositiveIntEnv } from '../../src/utils/parsing';

// ====================================================================
// readPositiveIntEnv()
// ====================================================================

describe('readPositiveIntEnv()', () => {
  const ENV_KEY = 'TEST_POSITIVE_INT';

  afterEach(() => {
    delete process.env[ENV_KEY];
  });

  test('reads a valid positive integer', () => {
    process.env[ENV_KEY] = '10';
    expect(readPositiveIntEnv(ENV_KEY, 99)).toBe(10);
  });

  test('returns fallback for missing env var', () => {
    expect(readPositiveIntEnv(ENV_KEY, 99)).toBe(99);
  });

  test('returns fallback for zero', () => {
    process.env[ENV_KEY] = '0';
    expect(readPositiveIntEnv(ENV_KEY, 99)).toBe(99);
  });

  test('returns fallback for negative value', () => {
    process.env[ENV_KEY] = '-5';
    expect(readPositiveIntEnv(ENV_KEY, 99)).toBe(99);
  });

  test('returns fallback for non-numeric string', () => {
    process.env[ENV_KEY] = 'abc';
    expect(readPositiveIntEnv(ENV_KEY, 99)).toBe(99);
  });
});

// ====================================================================
// readBoundedFloatEnv()
// ====================================================================

describe('readBoundedFloatEnv()', () => {
  const ENV_KEY = 'TEST_BOUNDED_FLOAT';

  afterEach(() => {
    delete process.env[ENV_KEY];
  });

  test('reads a valid float within bounds', () => {
    process.env[ENV_KEY] = '0.5';
    expect(readBoundedFloatEnv(ENV_KEY, 0.1)).toBe(0.5);
  });

  test('clamps to min when below range', () => {
    process.env[ENV_KEY] = '-1';
    expect(readBoundedFloatEnv(ENV_KEY, 0.5, 0, 1)).toBe(0);
  });

  test('clamps to max when above range', () => {
    process.env[ENV_KEY] = '2';
    expect(readBoundedFloatEnv(ENV_KEY, 0.5, 0, 1)).toBe(1);
  });

  test('returns fallback for missing env var', () => {
    expect(readBoundedFloatEnv(ENV_KEY, 0.42)).toBe(0.42);
  });

  test('returns fallback for non-numeric string', () => {
    process.env[ENV_KEY] = 'xyz';
    expect(readBoundedFloatEnv(ENV_KEY, 0.42)).toBe(0.42);
  });
});

// ====================================================================
// parseInt()
// ====================================================================

describe('parseInt()', () => {
  test('parses a valid integer', () => {
    expect(parseInt('42', 0)).toBe(42);
  });

  test('returns fallback for undefined', () => {
    expect(parseInt(undefined, 10)).toBe(10);
  });

  test('returns fallback for non-numeric string', () => {
    expect(parseInt('abc', 5)).toBe(5);
  });
});

// ====================================================================
// parseClampedFloat()
// ====================================================================

describe('parseClampedFloat()', () => {
  test('parses a valid float within range', () => {
    expect(parseClampedFloat('0.5')).toBe(0.5);
  });

  test('clamps value above max', () => {
    expect(parseClampedFloat('1.5', 0, 1)).toBe(1);
  });

  test('clamps value below min', () => {
    expect(parseClampedFloat('-0.5', 0, 1)).toBe(0);
  });

  test('returns undefined for empty string', () => {
    expect(parseClampedFloat('')).toBeUndefined();
  });

  test('returns undefined for undefined', () => {
    expect(parseClampedFloat(undefined)).toBeUndefined();
  });

  test('returns undefined for NaN string', () => {
    expect(parseClampedFloat('abc')).toBeUndefined();
  });
});
