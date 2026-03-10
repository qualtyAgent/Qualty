import { redactSensitiveData } from '../../src/infrastructure/langfuse/sanitize';

describe('redactSensitiveData', () => {
  // ── Primitive passthrough ──

  it('passes null and undefined through unchanged', () => {
    expect(redactSensitiveData(null)).toBeNull();
    expect(redactSensitiveData(undefined)).toBeUndefined();
  });

  it('passes numbers and booleans through unchanged', () => {
    expect(redactSensitiveData(42)).toBe(42);
    expect(redactSensitiveData(true)).toBe(true);
    expect(redactSensitiveData(false)).toBe(false);
  });

  it('converts Date to ISO string', () => {
    const date = new Date('2025-01-15T12:00:00Z');
    expect(redactSensitiveData(date)).toBe('2025-01-15T12:00:00.000Z');
  });

  it('converts unknown types to string via String()', () => {
    expect(redactSensitiveData(Symbol('test'))).toBe('Symbol(test)');
  });

  // ── Sensitive key redaction ──

  it('redacts values when the key matches sensitive patterns', () => {
    const input = {
      api_key: 'sk-abc123',
      apiKey: 'sk-def456',
      secret: 'my-secret',
      authorization: 'Bearer xyz',
      password: 'hunter2',
      private_key: '0xabc',
      privateKey: '0xdef',
      mnemonic: 'word1 word2 word3',
      seed: 'seed-value',
      signature: 'sig-value',
    };

    const result = redactSensitiveData(input) as Record<string, string>;

    expect(result.api_key).toBe('[REDACTED:api_key]');
    expect(result.apiKey).toBe('[REDACTED:apiKey]');
    expect(result.secret).toBe('[REDACTED:secret]');
    expect(result.authorization).toBe('[REDACTED:authorization]');
    expect(result.password).toBe('[REDACTED:password]');
    expect(result.private_key).toBe('[REDACTED:private_key]');
    expect(result.privateKey).toBe('[REDACTED:privateKey]');
    expect(result.mnemonic).toBe('[REDACTED:mnemonic]');
    expect(result.seed).toBe('[REDACTED:seed]');
    expect(result.signature).toBe('[REDACTED:signature]');
  });

  it('does NOT redact tokenAddress (no bare "token" in pattern)', () => {
    const result = redactSensitiveData({ tokenAddress: '7xKXtg...' }) as Record<string, string>;
    expect(result.tokenAddress).toBe('7xKXtg...');
  });

  // ── Inline secret scrubbing ──

  it('redacts Langfuse secret keys inline', () => {
    const text = 'key is sk-lf-abc12345-def';
    expect(redactSensitiveData(text)).toBe('key is [REDACTED]');
  });

  it('redacts Langfuse public keys inline', () => {
    const text = 'pk-lf-abc12345-def is the public key';
    expect(redactSensitiveData(text)).toBe('[REDACTED] is the public key');
  });

  it('redacts Bearer tokens inline', () => {
    const text = 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.test';
    expect(redactSensitiveData(text)).toBe('Authorization: [REDACTED]');
  });

  // ── Base64 blob omission ──

  it('omits base64 blobs when the key is "data"', () => {
    // 160+ chars, valid base64 alphabet, length divisible by 4
    const blob = 'A'.repeat(160);
    const result = redactSensitiveData(blob, 'data') as string;
    expect(result).toBe('[OMITTED_BASE64 length=160]');
  });

  it('does NOT omit short strings even if they look like base64', () => {
    const shortBlob = 'AAAA';
    expect(redactSensitiveData(shortBlob, 'data')).toBe('AAAA');
  });

  it('does NOT omit base64 blobs whose compact length is not divisible by 4', () => {
    // 161 chars — not divisible by 4
    const blob = 'A'.repeat(161);
    expect(redactSensitiveData(blob, 'data')).toBe(blob);
  });

  it('omits base64 blobs on non-"data" keys too (after inline redaction)', () => {
    // A string that survives inline redaction but is still a large base64 blob
    const blob = 'B'.repeat(160);
    const result = redactSensitiveData(blob, 'screenshot') as string;
    expect(result).toBe('[OMITTED_BASE64 length=160]');
  });

  // ── Arrays ──

  it('recursively redacts arrays', () => {
    const input = ['normal', 'sk-lf-abcd1234-test'];
    const result = redactSensitiveData(input) as string[];
    expect(result).toEqual(['normal', '[REDACTED]']);
  });

  // ── Nested objects ──

  it('recursively redacts nested objects', () => {
    const input = {
      config: {
        api_key: 'secret-123',
        name: 'test',
      },
    };
    const result = redactSensitiveData(input) as Record<string, Record<string, string>>;
    expect(result.config.api_key).toBe('[REDACTED:api_key]');
    expect(result.config.name).toBe('test');
  });

  // ── Circular references ──

  it('handles circular references without infinite loop', () => {
    const obj: Record<string, unknown> = { name: 'root' };
    obj.self = obj;

    const result = redactSensitiveData(obj) as Record<string, unknown>;
    expect(result.name).toBe('root');
    expect(result.self).toBe('[CIRCULAR_REF]');
  });

  // ── Base64 with whitespace ──

  it('strips whitespace before checking base64 compactness', () => {
    // 80 'A' chars + space + 80 'A' chars = 161 total, compact = 160 (divisible by 4)
    const blob = 'A'.repeat(80) + ' ' + 'A'.repeat(80);
    const result = redactSensitiveData(blob, 'data') as string;
    expect(result).toBe('[OMITTED_BASE64 length=161]');
  });
});
