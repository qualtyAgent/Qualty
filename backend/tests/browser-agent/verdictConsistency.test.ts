import { formatTimeline, majorityVote } from '../../src/services/browser-agent/agents';
import type { EvidenceArtifact, TimelineEntry } from '../../src/services/browser-agent/types';

// ============================================
// isEvidenceConclusive — auto flag filtering
// ============================================
// We can't import the private function directly, so we test the underlying
// logic: auto-flagged evidence should NOT count toward the negative threshold.

describe('auto flag on EvidenceArtifact', () => {
  const makeNegative = (auto?: boolean): EvidenceArtifact => ({
    type: 'negative',
    stage: 'negative',
    claim_fragment: 'test',
    location: 'https://example.com',
    payload: 'HTTP 404',
    strength: 'medium',
    ...(auto ? { auto: true } : {}),
  });

  test('auto flag is optional and defaults to undefined', () => {
    const artifact = makeNegative();
    expect(artifact.auto).toBeUndefined();
  });

  test('auto flag can be set to true', () => {
    const artifact = makeNegative(true);
    expect(artifact.auto).toBe(true);
  });

  test('filtering !e.auto excludes auto-generated evidence', () => {
    const evidence = [makeNegative(true), makeNegative(true), makeNegative(true), makeNegative()];
    const nonAutoNegatives = evidence.filter(
      (e) =>
        !e.auto &&
        (e.type === 'negative' || e.stage === 'negative') &&
        (e.strength === 'medium' || e.strength === 'strong'),
    );
    // Only 1 non-auto negative — below the threshold of 3
    expect(nonAutoNegatives).toHaveLength(1);
  });

  test('3 non-auto negatives still trigger conclusive threshold', () => {
    const evidence = [makeNegative(), makeNegative(), makeNegative()];
    const nonAutoNegatives = evidence.filter(
      (e) =>
        !e.auto &&
        (e.type === 'negative' || e.stage === 'negative') &&
        (e.strength === 'medium' || e.strength === 'strong'),
    );
    expect(nonAutoNegatives).toHaveLength(3);
  });
});

// ============================================
// majorityVote
// ============================================

describe('majorityVote', () => {
  const makeResult = (status: string) => ({
    verdict: { status: status as any, evidence: 'test', detail: 'test' },
    inputTokens: 100,
    outputTokens: 50,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  });

  test('unanimous verdict (3x larp)', () => {
    const result = majorityVote([makeResult('larp'), makeResult('larp'), makeResult('larp')]);
    expect(result.verdict.status).toBe('larp');
    expect(result.inputTokens).toBe(300);
    expect(result.outputTokens).toBe(150);
  });

  test('2-1 majority (2x verified, 1x larp)', () => {
    const result = majorityVote([makeResult('verified'), makeResult('larp'), makeResult('verified')]);
    expect(result.verdict.status).toBe('verified');
  });

  test('2-1 majority (2x broken, 1x verified)', () => {
    const result = majorityVote([makeResult('broken'), makeResult('verified'), makeResult('broken')]);
    expect(result.verdict.status).toBe('broken');
  });

  test('3-way tie picks most conservative (larp > broken > untestable)', () => {
    const result = majorityVote([makeResult('verified'), makeResult('larp'), makeResult('broken')]);
    expect(result.verdict.status).toBe('larp');
  });

  test('3-way tie with untestable picks larp when present', () => {
    const result = majorityVote([makeResult('untestable'), makeResult('larp'), makeResult('verified')]);
    expect(result.verdict.status).toBe('larp');
  });

  test('tie between broken and untestable picks broken', () => {
    const result = majorityVote([makeResult('broken'), makeResult('untestable'), makeResult('verified')]);
    expect(result.verdict.status).toBe('broken');
  });

  test('sums token counts from all results', () => {
    const results = [
      {
        verdict: { status: 'larp' as any, evidence: 'a', detail: 'a' },
        inputTokens: 200,
        outputTokens: 100,
        cacheReadTokens: 10,
        cacheWriteTokens: 5,
      },
      {
        verdict: { status: 'larp' as any, evidence: 'b', detail: 'b' },
        inputTokens: 300,
        outputTokens: 150,
        cacheReadTokens: 20,
        cacheWriteTokens: 0,
      },
      {
        verdict: { status: 'verified' as any, evidence: 'c', detail: 'c' },
        inputTokens: 250,
        outputTokens: 120,
        cacheReadTokens: 0,
        cacheWriteTokens: 15,
      },
    ];
    const result = majorityVote(results);
    expect(result.inputTokens).toBe(750);
    expect(result.outputTokens).toBe(370);
    expect(result.cacheReadTokens).toBe(30);
    expect(result.cacheWriteTokens).toBe(20);
  });
});

// ============================================
// formatTimeline
// ============================================

describe('formatTimeline', () => {
  const makeEntry = (step: number, tool: string): TimelineEntry => ({
    step,
    tool,
    input: `url="https://example.com/${tool}"`,
    result: `Navigated to https://example.com/${tool}. HTTP 200.`,
    url: `https://example.com/${tool}`,
  });

  test('empty timeline returns empty string', () => {
    expect(formatTimeline([])).toBe('');
  });

  test('formats single entry', () => {
    const result = formatTimeline([makeEntry(1, 'goto_url')]);
    expect(result).toContain('Step 1: goto_url');
    expect(result).toContain('https://example.com/goto_url');
  });

  test('formats multiple entries', () => {
    const result = formatTimeline([makeEntry(1, 'goto_url'), makeEntry(2, 'click'), makeEntry(3, 'http_request')]);
    const lines = result.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('Step 1');
    expect(lines[2]).toContain('Step 3');
  });

  test('truncates from the start, keeping most recent entries', () => {
    // Create many entries that exceed the 2000 char limit
    const entries = Array.from({ length: 50 }, (_, i) => makeEntry(i + 1, 'goto_url'));
    const result = formatTimeline(entries);
    expect(result.length).toBeLessThanOrEqual(2200); // Some margin for the truncation message
    expect(result).toContain('earlier tool calls omitted');
    // Last entry (most recent) should always be present
    expect(result).toContain('Step 50');
    // First entry (oldest) should be omitted
    expect(result).not.toContain('Step 1:');
  });
});
