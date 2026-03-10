import {
  extractJudgeVerdictFromResponse,
  parseJudgeVerdictFromToolInput,
} from '../../src/services/browser-agent/agents';

describe('judge structured-output contract', () => {
  test('parses valid verdict tool input', () => {
    const verdict = parseJudgeVerdictFromToolInput({
      status: 'verified',
      evidence: 'Execution succeeded end-to-end.',
      detail: 'fully functional',
      feedback: 'Optional feedback should be preserved when present.',
    });

    expect(verdict).toEqual({
      status: 'verified',
      evidence: 'Execution succeeded end-to-end.',
      detail: 'fully functional',
      feedback: 'Optional feedback should be preserved when present.',
    });
  });

  test('parses valid broken verdict', () => {
    const verdict = parseJudgeVerdictFromToolInput({
      status: 'broken',
      evidence: 'Token launch form submitted but transaction failed with RPC error.',
      detail: 'execution failed',
    });

    expect(verdict).toEqual({
      status: 'broken',
      evidence: 'Token launch form submitted but transaction failed with RPC error.',
      detail: 'execution failed',
    });
  });

  test('throws on invalid status enum', () => {
    expect(() =>
      parseJudgeVerdictFromToolInput({
        status: 'unknown',
        evidence: 'Some evidence',
        detail: 'some detail',
      }),
    ).toThrow('Judge status must be one of');
  });

  test('extracts verdict from required tool_use block', () => {
    const responseBlocks = [
      {
        type: 'tool_use',
        id: 'toolu_test',
        name: 'return_verdict',
        input: {
          status: 'larp',
          evidence: 'Feature did not meet pass condition.',
          detail: 'exists but not as claimed',
        },
      },
    ] as any;

    const extracted = extractJudgeVerdictFromResponse(responseBlocks);

    expect(extracted.verdict).toEqual({
      status: 'larp',
      evidence: 'Feature did not meet pass condition.',
      detail: 'exists but not as claimed',
    });
    expect(extracted.rawToolInput).toEqual({
      status: 'larp',
      evidence: 'Feature did not meet pass condition.',
      detail: 'exists but not as claimed',
    });
  });

  test('does not parse plain-text JSON when tool_use is missing', () => {
    const responseBlocks = [
      {
        type: 'text',
        text: '{"status":"larp","evidence":"text fallback","detail":"parse path"}',
      },
    ] as any;

    expect(() => extractJudgeVerdictFromResponse(responseBlocks)).toThrow(
      'Judge did not call required tool "return_verdict".',
    );
  });

  test('empty detail defaults to status value instead of throwing', () => {
    // Root cause fix: LLM sometimes sends empty detail string.
    // Detail is cosmetic — derive from status instead of crashing the verdict.
    const verdict = parseJudgeVerdictFromToolInput({
      status: 'larp',
      evidence: 'Feature not found anywhere on the site.',
      detail: '',
    });

    expect(verdict.status).toBe('larp');
    expect(verdict.evidence).toBe('Feature not found anywhere on the site.');
    expect(verdict.detail).toBe('larp');
  });

  test('missing detail defaults to status value', () => {
    const verdict = parseJudgeVerdictFromToolInput({
      status: 'verified',
      evidence: 'Token launched successfully.',
      detail: undefined,
    });

    expect(verdict.detail).toBe('verified');
  });

  test('parses valid untestable verdict', () => {
    const verdict = parseJudgeVerdictFromToolInput({
      status: 'untestable',
      evidence: 'Feature exists but requires DNS domain ownership verification.',
      detail: 'precondition not met',
    });

    expect(verdict).toEqual({
      status: 'untestable',
      evidence: 'Feature exists but requires DNS domain ownership verification.',
      detail: 'precondition not met',
    });
  });

  test('whitespace-only detail defaults to status value', () => {
    const verdict = parseJudgeVerdictFromToolInput({
      status: 'retry',
      evidence: 'Need more evidence.',
      detail: '   ',
    });

    expect(verdict.detail).toBe('retry');
  });
});
