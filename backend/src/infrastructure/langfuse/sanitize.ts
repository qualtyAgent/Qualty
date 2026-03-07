/**
 * @module Langfuse payload sanitization — redacts secrets and large blobs before sending trace events.
 *
 * {@link redactSensitiveData} is used in two places:
 * 1. Langfuse client `mask` callback — automatically redacts ALL events before sending
 * 2. Browser agent tracer — explicitly redacts generation input/metadata
 */

/** Regex matching env var key names that contain secrets (api_key, password, private_key, etc.). */
const SENSITIVE_KEY_PATTERN = /(api[-_]?key|secret|authorization|password|private[-_]?key|mnemonic|seed|signature)/i;

/** Inline patterns for Langfuse keys and Bearer tokens that appear inside string values. */
const INLINE_SECRET_PATTERNS = [/sk-lf-[a-z0-9-]{8,}/gi, /pk-lf-[a-z0-9-]{8,}/gi, /Bearer\s+[A-Za-z0-9._-]{8,}/gi];

/** Heuristic: returns `true` if the string looks like a base64 blob (>=160 chars, valid alphabet). */
const isLikelyBase64Blob = (value: string): boolean => {
  if (value.length < 160) return false;
  const compact = value.replace(/\s+/g, '');
  if (compact.length < 160 || compact.length % 4 !== 0) return false;
  return /^[A-Za-z0-9+/=]+$/.test(compact);
};

/**
 * Redacts a single string value. If the key name matches a sensitive pattern,
 * the entire value is replaced. Otherwise, inline secret patterns are scrubbed
 * and large base64 blobs (screenshots, encoded data) are omitted to save space.
 */
const sanitizeString = (value: string, key: string): string => {
  if (SENSITIVE_KEY_PATTERN.test(key)) return `[REDACTED:${key}]`;

  if (key.toLowerCase() === 'data' && isLikelyBase64Blob(value)) return `[OMITTED_BASE64 length=${value.length}]`;

  const redacted = INLINE_SECRET_PATTERNS.reduce((acc, pattern) => acc.replace(pattern, '[REDACTED]'), value);
  if (isLikelyBase64Blob(redacted)) return `[OMITTED_BASE64 length=${redacted.length}]`;

  return redacted;
};

/**
 * Recursively walks an arbitrary value tree, redacting sensitive strings and
 * base64 blobs. Tracks visited objects via a `WeakSet` to handle circular refs.
 */
export const redactSensitiveData = (
  value: unknown,
  key: string = 'root',
  seen: WeakSet<object> = new WeakSet<object>(),
): unknown => {
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') return sanitizeString(value, key);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString();

  if (Array.isArray(value)) return value.map((item) => redactSensitiveData(item, key, seen));

  if (typeof value === 'object') {
    if (seen.has(value as object)) return '[CIRCULAR_REF]';
    seen.add(value as object);

    const out: Record<string, unknown> = {};
    for (const [entryKey, entryValue] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(entryKey)) {
        out[entryKey] = `[REDACTED:${entryKey}]`;
      } else {
        out[entryKey] = redactSensitiveData(entryValue, entryKey, seen);
      }
    }

    return out;
  }

  return String(value);
};
