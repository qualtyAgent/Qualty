import * as emailService from '../../src/services/browser-agent/email/service';
import { executeGetEmailOtp } from '../../src/services/browser-agent/tools/getEmailOtp';
import { mockEmailSession, mockEmailToolContext } from '../mocks/factories';

// Mock the email service's waitForOtp
jest.mock('../../src/services/browser-agent/email/service', () => ({
  ...jest.requireActual('../../src/services/browser-agent/email/service'),
  waitForOtp: jest.fn(),
}));

const mockWaitForOtp = emailService.waitForOtp as jest.MockedFunction<typeof emailService.waitForOtp>;

const mockVlog = { log: jest.fn(), human: jest.fn(), section: jest.fn(), logStructured: jest.fn() };

describe('executeGetEmailOtp', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('returns code when OTP found', async () => {
    const context = mockEmailToolContext(mockEmailSession({ inboxId: 'inbox-test' }));
    mockWaitForOtp.mockResolvedValue({
      code: '483921',
      source: 'body',
      messageSubject: 'Verify your email',
    });

    const result = await executeGetEmailOtp({}, context, mockVlog as any);

    expect(result.text).toContain('483921');
    expect(result.text).toContain('Verify your email');
    expect(mockWaitForOtp).toHaveBeenCalledWith('inbox-test', 30_000);
  });

  test('returns magic link URL when found', async () => {
    const context = mockEmailToolContext(mockEmailSession({ inboxId: 'inbox-link' }));
    mockWaitForOtp.mockResolvedValue({
      code: 'https://example.com/verify?token=abc',
      source: 'link',
      messageSubject: 'Confirm email',
    });

    const result = await executeGetEmailOtp({}, context, mockVlog as any);

    expect(result.text).toContain('https://example.com/verify?token=abc');
    expect(result.text).toContain('goto_url');
  });

  test('returns retry message on timeout', async () => {
    const context = mockEmailToolContext(mockEmailSession());
    mockWaitForOtp.mockResolvedValue(null);

    const result = await executeGetEmailOtp({}, context, mockVlog as any);

    expect(result.text).toContain('No verification code found');
    expect(result.text).toContain('30 seconds');
  });

  test('clamps timeout to minimum 5 seconds', async () => {
    const context = mockEmailToolContext(mockEmailSession());
    mockWaitForOtp.mockResolvedValue(null);

    await executeGetEmailOtp({ timeout_seconds: 1 }, context, mockVlog as any);

    expect(mockWaitForOtp).toHaveBeenCalledWith(expect.any(String), 5_000);
  });

  test('clamps timeout to maximum 60 seconds', async () => {
    const context = mockEmailToolContext(mockEmailSession());
    mockWaitForOtp.mockResolvedValue(null);

    await executeGetEmailOtp({ timeout_seconds: 120 }, context, mockVlog as any);

    expect(mockWaitForOtp).toHaveBeenCalledWith(expect.any(String), 60_000);
  });

  test('uses custom timeout within bounds', async () => {
    const context = mockEmailToolContext(mockEmailSession());
    mockWaitForOtp.mockResolvedValue(null);

    await executeGetEmailOtp({ timeout_seconds: 15 }, context, mockVlog as any);

    expect(mockWaitForOtp).toHaveBeenCalledWith(expect.any(String), 15_000);
  });

  test('returns "not available" when session is null', async () => {
    const context = mockEmailToolContext(null);

    const result = await executeGetEmailOtp({}, context, mockVlog as any);

    expect(result.text).toContain('Email service not available');
    expect(mockWaitForOtp).not.toHaveBeenCalled();
  });

  test('returns "not available" when context is undefined', async () => {
    const result = await executeGetEmailOtp({}, undefined, mockVlog as any);

    expect(result.text).toContain('Email service not available');
    expect(mockWaitForOtp).not.toHaveBeenCalled();
  });
});
