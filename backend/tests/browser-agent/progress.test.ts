import { checkProgress } from '../../src/services/browser-agent/utils/progress';

describe('checkProgress', () => {
  test('reports progress when URL changes', () => {
    expect(checkProgress('https://example.com/live', 'https://example.com/', 0, 0)).toBe(true);
  });

  test('reports progress when evidence count increases', () => {
    expect(checkProgress('https://example.com/', 'https://example.com/', 3, 2)).toBe(true);
  });

  test('does not report progress when URL and evidence are unchanged', () => {
    expect(checkProgress('https://example.com/', 'https://example.com/', 2, 2)).toBe(false);
  });
});
