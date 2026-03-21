import { extractOtp } from '../../src/services/browser-agent/email/service';

// Test extractOtp directly — it's a pure function that doesn't need mocks.
// createEmailSession and waitForOtp depend on the AgentMail SDK client which
// is tested via the tool handler tests (getEmail, getEmailOtp) with service-level mocks.

describe('extractOtp', () => {
  test('extracts 6-digit code from subject', () => {
    const result = extractOtp('Your verification code is 483291', '');
    expect(result).toEqual({
      code: '483291',
      source: 'subject',
      messageSubject: 'Your verification code is 483291',
    });
  });

  test('extracts 4-digit code from subject', () => {
    const result = extractOtp('Code: 7382', '');
    expect(result).toEqual({
      code: '7382',
      source: 'subject',
      messageSubject: 'Code: 7382',
    });
  });

  test('extracts 8-digit code from subject', () => {
    const result = extractOtp('Your PIN: 93827164', '');
    expect(result).toEqual({
      code: '93827164',
      source: 'subject',
      messageSubject: 'Your PIN: 93827164',
    });
  });

  test('extracts code from body with "code:" prefix', () => {
    const result = extractOtp('Verify your account', 'Your verification code: 938271');
    expect(result).toEqual({
      code: '938271',
      source: 'body',
      messageSubject: 'Verify your account',
    });
  });

  test('extracts OTP from body with "OTP" prefix', () => {
    const result = extractOtp('Login attempt', 'Your OTP is 482931');
    expect(result).toEqual({
      code: '482931',
      source: 'body',
      messageSubject: 'Login attempt',
    });
  });

  test('extracts standalone 6-digit code from body', () => {
    const result = extractOtp('Welcome', 'Please enter 847293 to continue');
    expect(result).toEqual({
      code: '847293',
      source: 'body',
      messageSubject: 'Welcome',
    });
  });

  test('extracts magic link URL with token param', () => {
    const result = extractOtp('Confirm email', 'Click here: https://app.example.com/auth?token=abc123');
    expect(result).toEqual({
      code: 'https://app.example.com/auth?token=abc123',
      source: 'link',
      messageSubject: 'Confirm email',
    });
  });

  test('extracts magic link URL with verify path', () => {
    const result = extractOtp('Confirm', 'Visit https://example.com/verify/abc123 to confirm');
    expect(result).toEqual({
      code: 'https://example.com/verify/abc123',
      source: 'link',
      messageSubject: 'Confirm',
    });
  });

  test('extracts magic link URL with confirm path', () => {
    const result = extractOtp('Confirm', 'Go to https://example.com/confirm?code=xyz');
    expect(result).toEqual({
      code: 'https://example.com/confirm?code=xyz',
      source: 'link',
      messageSubject: 'Confirm',
    });
  });

  test('returns null when no OTP found', () => {
    const result = extractOtp('Welcome to our platform', 'Thanks for signing up!');
    expect(result).toBeNull();
  });

  test('returns null for empty inputs', () => {
    const result = extractOtp('', '');
    expect(result).toBeNull();
  });

  test('prefers subject code over body code', () => {
    const result = extractOtp('Code: 111111', 'Your code: 222222');
    expect(result!.code).toBe('111111');
    expect(result!.source).toBe('subject');
  });

  test('prefers body code pattern over standalone 6-digit', () => {
    const result = extractOtp('Verify', 'Amount: 500000. Your OTP: 123456');
    expect(result!.code).toBe('123456');
    expect(result!.source).toBe('body');
  });

  test('prefers body code over magic link', () => {
    const result = extractOtp('Verify', 'Code: 654321 or visit https://example.com/verify/abc');
    expect(result!.code).toBe('654321');
    expect(result!.source).toBe('body');
  });

  test('ignores numbers shorter than 4 digits in subject', () => {
    const result = extractOtp('Step 3: verify', '');
    expect(result).toBeNull();
  });

  test('ignores numbers longer than 8 digits in subject', () => {
    const result = extractOtp('Order 123456789', '');
    expect(result).toBeNull();
  });
});
