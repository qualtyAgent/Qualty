import { executeGetEmail } from '../../src/services/browser-agent/tools/getEmail';
import { mockEmailSession, mockEmailToolContext } from '../mocks/factories';

describe('executeGetEmail', () => {
  test('returns email address and password when session exists', () => {
    const session = mockEmailSession({
      emailAddress: 'qualty-xyz@agentmail.to',
      password: 'TestPass123!',
    });
    const context = mockEmailToolContext(session);

    const result = executeGetEmail(context);

    expect(result.text).toContain('qualty-xyz@agentmail.to');
    expect(result.text).toContain('TestPass123!');
    expect(result.text).toContain('Temporary email ready');
  });

  test('returns "not available" when session is null', () => {
    const context = mockEmailToolContext(null);

    const result = executeGetEmail(context);

    expect(result.text).toContain('Email service not available');
  });

  test('returns "not available" when context is undefined', () => {
    const result = executeGetEmail(undefined);

    expect(result.text).toContain('Email service not available');
  });
});
