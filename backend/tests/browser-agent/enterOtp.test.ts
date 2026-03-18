import { executeEnterOtp } from '../../src/services/browser-agent/tools/enterOtp';

const mockVlog = {
  log: jest.fn(),
  human: jest.fn(),
  section: jest.fn(),
  logStructured: jest.fn(),
};

const createMockPage = (evaluateResults: unknown[] = []) => {
  let callIndex = 0;
  return {
    evaluate: jest.fn().mockImplementation(() => {
      return Promise.resolve(evaluateResults[callIndex++]);
    }),
    keyboard: {
      press: jest.fn().mockResolvedValue(undefined),
      type: jest.fn().mockResolvedValue(undefined),
    },
    waitForTimeout: jest.fn().mockResolvedValue(undefined),
  } as any;
};

describe('executeEnterOtp', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('returns error when code param is missing', async () => {
    const page = createMockPage();
    const result = await executeEnterOtp(page, {}, mockVlog as any);
    expect(result.text).toContain('code');
    expect(result.text).toContain('required');
  });

  test('returns error for non-numeric code', async () => {
    const page = createMockPage();
    const result = await executeEnterOtp(page, { code: 'abc123' }, mockVlog as any);
    expect(result.text).toContain('4-8 digits');
  });

  test('returns error for code shorter than 4 digits', async () => {
    const page = createMockPage();
    const result = await executeEnterOtp(page, { code: '123' }, mockVlog as any);
    expect(result.text).toContain('4-8 digits');
  });

  test('returns error for code longer than 8 digits', async () => {
    const page = createMockPage();
    const result = await executeEnterOtp(page, { code: '123456789' }, mockVlog as any);
    expect(result.text).toContain('4-8 digits');
  });

  test('returns failure when no OTP inputs found', async () => {
    const page = createMockPage([{ found: 0, strategy: 'none' }]);
    const result = await executeEnterOtp(page, { code: '483921' }, mockVlog as any);
    expect(result.text).toContain('Could not find OTP input');
    expect(page.keyboard.type).not.toHaveBeenCalled();
  });

  test('types code and reports enabled verify button', async () => {
    const page = createMockPage([
      { found: 6, strategy: 'maxlength-1-group' },
      { verifyButtonText: 'Verify & Sign In', verifyButtonDisabled: false },
    ]);

    const result = await executeEnterOtp(page, { code: '263004' }, mockVlog as any);

    expect(page.keyboard.press).toHaveBeenCalledWith('Control+a');
    expect(page.keyboard.press).toHaveBeenCalledWith('Backspace');
    expect(page.keyboard.type).toHaveBeenCalledWith('263004', { delay: 50 });
    expect(page.waitForTimeout).toHaveBeenCalledWith(500);
    expect(result.text).toContain('263004');
    expect(result.text).toContain('maxlength-1-group');
    expect(result.text).toContain('Click "Verify & Sign In"');
  });

  test('reports disabled verify button', async () => {
    const page = createMockPage([
      { found: 1, strategy: 'autocomplete-otc' },
      { verifyButtonText: 'Submit', verifyButtonDisabled: true },
    ]);

    const result = await executeEnterOtp(page, { code: '7382' }, mockVlog as any);

    expect(result.text).toContain('"Submit" is disabled');
  });

  test('reports no verify button found', async () => {
    const page = createMockPage([
      { found: 1, strategy: 'keyword-context' },
      { verifyButtonText: null, verifyButtonDisabled: null },
    ]);

    const result = await executeEnterOtp(page, { code: '938271' }, mockVlog as any);

    expect(result.text).toContain('No verify button detected');
    expect(result.text).toContain('auto-submit');
  });

  test('handles already-focused strategy', async () => {
    const page = createMockPage([
      { found: 1, strategy: 'already-focused' },
      { verifyButtonText: 'Continue', verifyButtonDisabled: false },
    ]);

    const result = await executeEnterOtp(page, { code: '482931' }, mockVlog as any);

    expect(result.text).toContain('already-focused');
    expect(page.keyboard.type).toHaveBeenCalledWith('482931', { delay: 50 });
  });

  test('trims whitespace from code', async () => {
    const page = createMockPage([
      { found: 1, strategy: 'numeric-single' },
      { verifyButtonText: null, verifyButtonDisabled: null },
    ]);

    const result = await executeEnterOtp(page, { code: ' 483921 ' }, mockVlog as any);

    expect(page.keyboard.type).toHaveBeenCalledWith('483921', { delay: 50 });
    expect(result.text).toContain('483921');
  });
});
