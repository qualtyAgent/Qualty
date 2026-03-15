// ============================================
// email/config.ts — Email auth configuration
// ============================================
// Mirrors wallet-config.ts pattern: constants + env var accessors.

/** AgentMail API key — read from env at module load time. */
export const AGENTMAIL_API_KEY = process.env.AGENTMAIL_API_KEY;

/**
 * Email auth is enabled when an AgentMail API key is configured.
 * Same pattern as `WALLET_ENABLED` — having the key set is the signal.
 */
export const EMAIL_ENABLED = !!AGENTMAIL_API_KEY;

/** Interval (ms) between polls when waiting for an OTP email. */
export const OTP_POLL_INTERVAL_MS = 2_000;

/** Default timeout (ms) for waiting for an OTP email. */
export const OTP_POLL_TIMEOUT_MS = 30_000;

/** Default password used for filling sign-up forms. */
export const DEFAULT_SIGNUP_PASSWORD = 'QualtyTest_2024!';
