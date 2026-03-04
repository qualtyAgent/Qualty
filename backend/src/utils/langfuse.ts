/**
 * Langfuse client singleton — opt-in LLM trace visualization.
 *
 * The client is created lazily on first use and cached for the process lifetime.
 * When `LANGFUSE_SECRET_KEY` / `LANGFUSE_PUBLIC_KEY` are not set, {@link getLangfuse}
 * returns `null` — all tracing code becomes a no-op with zero overhead.
 *
 * Required env vars (add to `backend/.env`):
 * - `LANGFUSE_SECRET_KEY=sk-lf-...`
 * - `LANGFUSE_PUBLIC_KEY=pk-lf-...`
 * - `LANGFUSE_BASE_URL=http://localhost:3002` (defaults to this if omitted)
 *
 * @module
 */

import { Logger } from '@nestjs/common';
import { Langfuse } from 'langfuse';

import { CONFIG } from '../config';

const logger = new Logger('Langfuse');

/** Regex matching env var key names that contain secrets (api_key, password, private_key, etc.). */
const SENSITIVE_KEY_PATTERN =
  /(api[-_]?key|secret|token|authorization|password|private[-_]?key|mnemonic|seed|signature)/i;

/** Inline patterns for Langfuse keys and Bearer tokens that appear inside string values. */
const INLINE_SECRET_PATTERNS = [/sk-lf-[a-z0-9-]{8,}/gi, /pk-lf-[a-z0-9-]{8,}/gi, /Bearer\s+[A-Za-z0-9._-]{8,}/gi];

/** Heuristic: returns `true` if the string looks like a base64 blob (>=200 chars, valid alphabet). */
const isLikelyBase64Blob = (value: string): boolean => {
  if (value.length < 200) return false;
  const compact = value.replace(/\s+/g, '');
  if (compact.length < 200 || compact.length % 4 !== 0) return false;
  return /^[A-Za-z0-9+/=]+$/.test(compact);
};

/**
 * Redact a single string value. If the key name matches a sensitive pattern,
 * the entire value is replaced. Otherwise, inline secret patterns are scrubbed
 * and large base64 blobs (screenshots, encoded data) are omitted to save space.
 */
const maskString = (value: string, key: string): string => {
  if (SENSITIVE_KEY_PATTERN.test(key)) {
    return `[REDACTED:${key}]`;
  }
  const redacted = INLINE_SECRET_PATTERNS.reduce((acc, pattern) => acc.replace(pattern, '[REDACTED]'), value);
  if (key.toLowerCase() === 'data' && isLikelyBase64Blob(redacted)) {
    return `[OMITTED_BASE64 length=${redacted.length}]`;
  }
  if (isLikelyBase64Blob(redacted)) {
    return `[OMITTED_BASE64 length=${redacted.length}]`;
  }
  return redacted;
};

/**
 * Recursively walk an arbitrary value tree, redacting sensitive strings and
 * base64 blobs. Tracks visited objects via a `WeakSet` to handle circular refs.
 */
const maskValue = (value: unknown, key: string = 'root', seen: WeakSet<object> = new WeakSet<object>()): unknown => {
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') return maskString(value, key);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString();

  if (Array.isArray(value)) {
    return value.map((item) => maskValue(item, key, seen));
  }

  if (typeof value === 'object') {
    if (seen.has(value as object)) return '[CIRCULAR_REF]';
    seen.add(value as object);

    const out: Record<string, unknown> = {};
    for (const [entryKey, entryValue] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(entryKey)) {
        out[entryKey] = `[REDACTED:${entryKey}]`;
      } else {
        out[entryKey] = maskValue(entryValue, entryKey, seen);
      }
    }
    return out;
  }

  return String(value);
};

/** Langfuse `mask` callback — entry point for redacting trace event payloads. */
const maskLangfuseEvent = ({ data }: { data: unknown }): unknown => maskValue(data);

/**
 * Singleton instance — created once, reused across all verification runs.
 * `null` means "not initialized yet", `undefined` means "disabled (no env vars)".
 */
let instance: Langfuse | null | undefined;

/**
 * Returns the shared Langfuse client, or `null` if tracing is disabled.
 *
 * The first call initializes the client from {@link CONFIG.langfuse}; subsequent
 * calls return the cached instance. Returns `null` when `secretKey` or
 * `publicKey` are missing — callers should check for `null`.
 */
export const getLangfuse = (): Langfuse | null => {
  // Already resolved (either a client or explicitly disabled)
  if (instance !== undefined) return instance ?? null;

  const { secretKey, publicKey, baseUrl, sampleRate, environment, release } = CONFIG.langfuse;

  // If either key is missing, disable tracing permanently for this process.
  // This avoids re-checking on every call.
  if (!secretKey || !publicKey) {
    instance = null;
    return null;
  }

  // Create the Langfuse client with the user's keys.
  // baseUrl defaults to the self-hosted instance at localhost:3002.
  instance = new Langfuse({
    secretKey,
    publicKey,
    baseUrl,
    // Send events in small batches for near-real-time visibility in the UI.
    // In production you'd increase this to reduce network overhead.
    flushAt: 5,
    flushInterval: 1500,
    environment,
    release,
    mask: maskLangfuseEvent,
    ...(sampleRate !== undefined ? { sampleRate } : {}),
  });

  const sampleRateInfo = sampleRate !== undefined ? `, sampleRate=${sampleRate}` : '';
  logger.log(
    `Tracing enabled — traces will appear at ${baseUrl} (env=${environment}, release=${release}${sampleRateInfo})`,
  );

  return instance;
};

/**
 * Flush pending Langfuse events and close the client. Call during NestJS
 * application shutdown to ensure all buffered trace events are sent
 * before the process exits.
 */
export const shutdownLangfuse = async (): Promise<void> => {
  if (instance) {
    await instance.shutdownAsync();
    logger.log('Shutdown complete — all events flushed');
  }
};
