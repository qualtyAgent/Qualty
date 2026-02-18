import { hasExpectedEvidenceDelta, isExecutableJudgeFeedback } from '../../src/services/browser-agent/retryPolicy';

describe('retryPolicy', () => {
  test('accepts executable feedback with evidence delta language', () => {
    const feedback = 'Click the Generate button, then verify API response payload and output URL.';
    expect(isExecutableJudgeFeedback(feedback)).toBe(true);
    expect(hasExpectedEvidenceDelta(feedback)).toBe(true);
  });

  test('rejects non-executable generic feedback', () => {
    const feedback = 'Try harder and keep investigating.';
    expect(isExecutableJudgeFeedback(feedback)).toBe(false);
    expect(hasExpectedEvidenceDelta(feedback)).toBe(false);
  });
});
