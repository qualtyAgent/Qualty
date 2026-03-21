// ============================================
// email/service.ts — AgentMail inbox creation + OTP extraction
// ============================================

import { AgentMailClient } from 'agentmail';

import { CONFIG } from '../../../config';
import { randomId } from '../../../utils/random';
import type { EmailSession, OtpResult } from './types';

const emailConfig = CONFIG.browser.email;

// Lazy-initialized AgentMail client (created on first use).
let client: AgentMailClient | null = null;

const getClient = (): AgentMailClient => {
  if (!client) {
    if (!emailConfig.agentmailApiKey) throw new Error('AGENTMAIL_API_KEY is not configured');
    client = new AgentMailClient({ apiKey: emailConfig.agentmailApiKey });
  }
  return client;
};

/**
 * Create a temporary email inbox for a verification run.
 * Each run gets its own inbox so OTPs don't cross-contaminate.
 */
export const createEmailSession = async (runId: string): Promise<EmailSession> => {
  const agentmail = getClient();
  const username = `qualty-${randomId()}`;
  const domain = 'agentmail.to';
  const inbox = await agentmail.inboxes.create({ username, domain, displayName: `qualty-${runId}` });

  return {
    inboxId: inbox.inboxId,
    emailAddress: `${username}@${domain}`,
    password: emailConfig.defaultSignupPassword,
  };
};

/**
 * Delete a temporary inbox after the verification run completes.
 * Fire-and-forget — failures are logged but don't block the caller.
 */
export const deleteEmailSession = async (inboxId: string): Promise<void> => {
  const agentmail = getClient();
  await agentmail.inboxes.delete(inboxId);
};

// ---- OTP extraction helpers ----

/** Regex patterns for OTP codes in email subject lines. */
const SUBJECT_CODE_PATTERN = /\b(\d{4,8})\b/;

/** Regex patterns for OTP codes in email body text. */
const BODY_CODE_PATTERNS = [
  /(?:code|otp|pin|token)[:\s]+(\d{4,8})\b/i,
  /(?:verification|confirm(?:ation)?|security)\s+code[:\s]+(\d{4,8})\b/i,
  /\b(\d{6})\b/, // Standalone 6-digit code (most common OTP length)
];

/** Regex patterns for magic link URLs in email body text. */
const MAGIC_LINK_PATTERNS = [
  /https?:\/\/\S+[?&](?:token|code|verify|confirm|auth)[=]\S+/i,
  /https?:\/\/\S+\/(?:verify|confirm|activate|auth)\S*/i,
];

/**
 * Extract an OTP code or magic link from email text.
 * Checks subject first (fastest), then body patterns, then magic links.
 */
export const extractOtp = (subject: string, bodyText: string): OtpResult | null => {
  // 1. Check subject for a numeric code
  const subjectMatch = subject.match(SUBJECT_CODE_PATTERN);
  if (subjectMatch) {
    return { code: subjectMatch[1], source: 'subject', messageSubject: subject };
  }

  // 2. Check body for OTP code patterns
  for (const pattern of BODY_CODE_PATTERNS) {
    const bodyMatch = bodyText.match(pattern);
    if (bodyMatch) {
      return { code: bodyMatch[1], source: 'body', messageSubject: subject };
    }
  }

  // 3. Check for magic link URLs
  for (const pattern of MAGIC_LINK_PATTERNS) {
    const linkMatch = bodyText.match(pattern);
    if (linkMatch) {
      return { code: linkMatch[0], source: 'link', messageSubject: subject };
    }
  }

  return null;
};

/**
 * Poll the inbox for new messages and extract an OTP code or magic link.
 * Returns `null` if no OTP is found within the timeout.
 *
 * For each message in the list, we fetch the full message to access `extractedText`/`text`
 * (the list endpoint returns `MessageItem` which only has `subject` and `preview`).
 *
 * @param inboxId - AgentMail inbox ID to poll
 * @param timeoutMs - Maximum time to wait (clamped to 5-60 seconds by caller)
 */
export const waitForOtp = async (
  inboxId: string,
  timeoutMs: number = emailConfig.otpPollTimeoutMs,
): Promise<OtpResult | null> => {
  const agentmail = getClient();
  const deadline = Date.now() + timeoutMs;
  const checkedIds = new Set<string>();

  while (Date.now() < deadline) {
    const listResponse = await agentmail.inboxes.messages.list(inboxId);
    const messageItems = listResponse.messages ?? [];

    // Check only new messages (skip already-checked ones)
    for (const item of messageItems) {
      if (checkedIds.has(item.messageId)) continue;
      checkedIds.add(item.messageId);

      // First try subject + preview (avoids full message fetch)
      const subject = item.subject ?? '';
      const preview = item.preview ?? '';
      const quickResult = extractOtp(subject, preview);
      if (quickResult) return quickResult;

      // Fetch full message for body text
      const fullMessage = await agentmail.inboxes.messages.get(inboxId, item.messageId);
      const bodyText = fullMessage.extractedText ?? fullMessage.text ?? '';
      const result = extractOtp(subject, bodyText);
      if (result) return result;
    }

    // Wait before polling again (unless we've exceeded the deadline)
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(emailConfig.otpPollIntervalMs, remaining)));
  }

  return null;
};
