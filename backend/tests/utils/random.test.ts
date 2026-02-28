import { randomId } from '../../src/utils/random';

describe('randomId()', () => {
  test('returns an 8-character hex string', () => {
    const id = randomId();
    expect(id).toHaveLength(8);
    expect(id).toMatch(/^[0-9a-f]{8}$/);
  });

  test('returns different values on successive calls', () => {
    const a = randomId();
    const b = randomId();
    expect(a).not.toBe(b);
  });
});
