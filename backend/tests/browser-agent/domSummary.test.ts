import { collapseMarkLines } from '../../src/services/browser-agent/utils/domSummary';

describe('collapseMarkLines', () => {
  test('collapses 5+ consecutive single-char marks into a text line', () => {
    // Simulates a typewriter animation: each letter is a separate <mark> tag
    const lines = [
      '  - mark: "h"',
      '  - mark: "e"',
      '  - mark: "l"',
      '  - mark: "l"',
      '  - mark: "o"',
    ];
    const result = collapseMarkLines(lines);
    expect(result).toEqual(['  - text: "hello"']);
  });

  test('keeps run of 2 marks as-is (below 3-mark threshold)', () => {
    const lines = ['  - mark: "a"', '  - mark: "b"'];
    const result = collapseMarkLines(lines);
    // Short run — keep original lines unchanged
    expect(result).toEqual(lines);
  });

  test('collapses exactly 3 marks (minimum threshold)', () => {
    const lines = ['  - mark: "a"', '  - mark: "b"', '  - mark: "c"'];
    const result = collapseMarkLines(lines);
    expect(result).toEqual(['  - text: "abc"']);
  });

  test('empty marks become spaces between words', () => {
    // `- mark` with no value = whitespace separator between words
    // e.g. <mark>a</mark><mark></mark><mark>b</mark> → "a b"
    const lines = ['- mark: "a"', '- mark', '- mark: "b"'];
    const result = collapseMarkLines(lines);
    expect(result).toEqual(['- text: "a b"']);
  });

  test('multi-char marks pass through unchanged', () => {
    // `- mark: "important"` is NOT a single-char mark — leave it alone
    const lines = ['  - mark: "important"', '  - mark: "note"', '  - mark: "here"'];
    const result = collapseMarkLines(lines);
    expect(result).toEqual(lines);
  });

  test('handles unquoted single-char format', () => {
    // Playwright sometimes emits `- mark: z` instead of `- mark: "z"`
    const lines = ['- mark: z', '- mark: a', '- mark: u', '- mark: t', '- mark: h'];
    const result = collapseMarkLines(lines);
    expect(result).toEqual(['- text: "zauth"']);
  });

  test('preserves indentation from first mark in run', () => {
    const lines = ['    - mark: "x"', '    - mark: "y"', '    - mark: "z"'];
    const result = collapseMarkLines(lines);
    expect(result).toEqual(['    - text: "xyz"']);
  });

  test('non-mark lines between marks break the run', () => {
    const lines = [
      '- mark: "a"',
      '- mark: "b"',
      '- mark: "c"',
      '- button "Click"', // Breaks the run
      '- mark: "d"',
      '- mark: "e"',
      '- mark: "f"',
    ];
    const result = collapseMarkLines(lines);
    expect(result).toEqual([
      '- text: "abc"', // First run collapsed
      '- button "Click"', // Non-mark line preserved
      '- text: "def"', // Second run collapsed
    ]);
  });

  test('mixed quoted and unquoted formats in same run', () => {
    const lines = ['- mark: "a"', '- mark: b', '- mark: "c"'];
    const result = collapseMarkLines(lines);
    expect(result).toEqual(['- text: "abc"']);
  });

  test('all-empty marks in a run are dropped', () => {
    // 3+ empty marks with no content at all — result is all spaces, which trims to empty
    const lines = ['- mark', '- mark', '- mark'];
    const result = collapseMarkLines(lines);
    // Collapsed text is "   ".trim() = "" → empty, so dropped entirely
    expect(result).toEqual([]);
  });

  test('passes through lines with no marks unchanged', () => {
    const lines = ['- heading "Welcome" [level=1]', '- button "Connect Wallet"', '- link "Docs"'];
    const result = collapseMarkLines(lines);
    expect(result).toEqual(lines);
  });
});
