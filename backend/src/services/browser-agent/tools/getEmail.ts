// ============================================
// tools/getEmail.ts — get_temp_email tool handler
// ============================================
// Returns the session's temporary email address + password for sign-up forms.
// No page interaction — pure data retrieval from the email session context.

import type { EmailToolContext } from '../email';
import type { ToolResult } from './executeTool';

export const executeGetEmail = (emailContext?: EmailToolContext): ToolResult => {
  if (!emailContext?.session) {
    return { text: 'Email service not available. Cannot create temporary email addresses in this session.' };
  }

  const { emailAddress, password } = emailContext.session;
  return {
    text:
      `Temporary email ready.\n` +
      `Email: ${emailAddress}\n` +
      `Password: ${password}\n\n` +
      `Use these credentials to fill sign-up or login forms. ` +
      `After submitting, call get_email_otp to retrieve any verification code sent to this address.`,
  };
};
