import { isStuckLoadingCandidate } from '../../src/services/browser-agent/orchestrator';

describe('isStuckLoadingCandidate', () => {
  test('returns true when SPA framework detected, few interactive elements, and loading indicator present', () => {
    const result = isStuckLoadingCandidate(
      ['React', 'Vite'],
      0,
      '- document: Loading...\n  - img "logo"\n  - progressbar "Loading application"',
    );
    expect(result).toBe(true);
  });

  test('returns true with exactly 2 interactive elements (threshold boundary)', () => {
    const result = isStuckLoadingCandidate(['React'], 2, '- document: Please wait\n  - button "Refresh"');
    expect(result).toBe(true);
  });

  test('returns false when no tech signals (static site, not a stuck SPA)', () => {
    const result = isStuckLoadingCandidate([], 0, '- document: Loading...');
    expect(result).toBe(false);
  });

  test('returns false when enough interactive elements are rendered (SPA loaded fine)', () => {
    const result = isStuckLoadingCandidate(
      ['React'],
      15,
      '- document: Dashboard\n  - button "Connect Wallet"\n  - textbox "Search"',
    );
    expect(result).toBe(false);
  });

  test('returns false when 3 interactive elements present (just above threshold)', () => {
    const result = isStuckLoadingCandidate(['Vue'], 3, '- document: Loading...\n  - button "Retry"');
    expect(result).toBe(false);
  });

  test('returns false when no loading indicator text in snapshot', () => {
    const result = isStuckLoadingCandidate(
      ['React'],
      0,
      '- document: My App\n  - heading "Welcome"\n  - paragraph "Some content"',
    );
    expect(result).toBe(false);
  });

  test('detects "spinner" keyword in snapshot', () => {
    const result = isStuckLoadingCandidate(['Next.js'], 1, '- document\n  - img "spinner"');
    expect(result).toBe(true);
  });

  test('detects "skeleton" keyword in snapshot', () => {
    const result = isStuckLoadingCandidate(['React'], 0, '- document\n  - generic "skeleton-container"');
    expect(result).toBe(true);
  });

  test('detects "initializing" keyword in snapshot', () => {
    const result = isStuckLoadingCandidate(['Vite'], 0, '- document: Initializing application...');
    expect(result).toBe(true);
  });

  test('detects "connecting" keyword in snapshot', () => {
    const result = isStuckLoadingCandidate(['React'], 1, '- document\n  - heading "Connecting to server"');
    expect(result).toBe(true);
  });

  test('detects "please wait" keyword in snapshot', () => {
    const result = isStuckLoadingCandidate(['React'], 0, '- document\n  - paragraph "Please wait..."');
    expect(result).toBe(true);
  });

  test('is case-insensitive for loading indicator detection', () => {
    const result = isStuckLoadingCandidate(['React'], 0, '- document: LOADING...');
    expect(result).toBe(true);
  });
});
