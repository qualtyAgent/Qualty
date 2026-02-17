import assert from 'node:assert/strict';
import test from 'node:test';

import { checkProgress } from '../../src/services/browser-agent/utils/progress';

test('reports progress when URL changes', () => {
  assert.equal(checkProgress('https://example.com/live', 'https://example.com/', 0, 0), true);
});

test('reports progress when evidence count increases', () => {
  assert.equal(checkProgress('https://example.com/', 'https://example.com/', 3, 2), true);
});

test('does not report progress when URL and evidence are unchanged', () => {
  assert.equal(checkProgress('https://example.com/', 'https://example.com/', 2, 2), false);
});
