// ============================================
// email/types.ts — Type definitions for the email auth module
// ============================================

/** In-memory email session created for a single verification run. */
export interface EmailSession {
  /** AgentMail inbox ID — used for polling messages. */
  inboxId: string;
  /** Full email address (e.g. "qualty-run-abc@agentmail.to"). */
  emailAddress: string;
  /** Generated password for filling sign-up forms. */
  password: string;
}

/** Extracted OTP code or magic link from an incoming email. */
export interface OtpResult {
  /** The extracted OTP code (digits) or magic link URL. */
  code: string;
  /** Where the OTP was found: "subject", "body", or "link". */
  source: 'subject' | 'body' | 'link';
  /** Subject line of the email that contained the OTP. */
  messageSubject: string;
}

/** Context threaded from orchestrator → investigator → executeTool for email tools. */
export interface EmailToolContext {
  /** null when email is not configured (`EMAIL_ENABLED=false`). */
  session: EmailSession | null;
}
