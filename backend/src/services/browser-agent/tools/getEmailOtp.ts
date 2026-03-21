// ============================================
// tools/getEmailOtp.ts — get_email_otp tool handler
// ============================================
// Polls the temporary email inbox for OTP codes or magic links.
// Returns the code when found, or a retry message on timeout.

import type { EmailToolContext } from '../email';
import { waitForOtp } from '../email';
import { VLog } from '../logger';
import type { ToolResult } from './executeTool';

export const executeGetEmailOtp = async (
  toolInput: Record<string, unknown>,
  emailContext: EmailToolContext | undefined,
  vlog: VLog,
): Promise<ToolResult> => {
  if (!emailContext?.session) {
    return { text: 'Email service not available. Cannot retrieve OTP codes in this session.' };
  }

  // Clamp timeout between 5-60 seconds
  const rawTimeout = (toolInput.timeout_seconds as number) ?? 30;
  const timeoutSeconds = Math.max(5, Math.min(60, rawTimeout));
  const timeoutMs = timeoutSeconds * 1_000;

  vlog.log(`  [get_email_otp] Polling inbox ${emailContext.session.inboxId} (timeout: ${timeoutSeconds}s)`);

  const result = await waitForOtp(emailContext.session.inboxId, timeoutMs);

  if (!result) {
    return {
      text:
        `No verification code found after waiting ${timeoutSeconds} seconds. ` +
        `The email may not have arrived yet. You can:\n` +
        `1. Call get_email_otp again with a longer timeout\n` +
        `2. Check if the sign-up form shows an error (wrong email, rate limit)\n` +
        `3. Try re-submitting the form to trigger a new verification email`,
    };
  }

  const sourceLabel = result.source === 'link' ? 'magic link' : `${result.source} code`;

  vlog.log(`  [get_email_otp] Found ${sourceLabel}: ${result.code.slice(0, 40)}... (from: "${result.messageSubject}")`);

  if (result.source === 'link') {
    return {
      text:
        `Verification link found in email "${result.messageSubject}".\n` +
        `URL: ${result.code}\n\n` +
        `Use goto_url to navigate to this link and complete verification.`,
    };
  }

  return {
    text:
      `Verification code found in email "${result.messageSubject}".\n` +
      `Code: ${result.code}\n` +
      `Source: ${result.source}\n\n` +
      `Enter this code in the verification form using type_text.`,
  };
};
