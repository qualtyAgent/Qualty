import { lookup } from 'dns/promises';

import { executeHttpRequest, isPrivateIp } from '../../src/services/browser-agent/tools/httpRequest';

// ── isPrivateIp ─────────────────────────────────────────────────────

describe('isPrivateIp', () => {
  test.each([
    ['127.0.0.1', 'IPv4 loopback'],
    ['127.255.255.255', 'IPv4 loopback (end of range)'],
    ['10.0.0.1', 'Class A private'],
    ['10.255.255.255', 'Class A private (end of range)'],
    ['192.168.0.1', 'Class C private'],
    ['192.168.255.255', 'Class C private (end of range)'],
    ['172.16.0.1', 'Class B private (start)'],
    ['172.31.255.255', 'Class B private (end)'],
    ['172.20.0.1', 'Class B private (middle)'],
    ['169.254.169.254', 'Link-local / cloud metadata'],
    ['169.254.0.1', 'Link-local (start)'],
    ['0.0.0.0', 'Unspecified'],
    ['0.1.2.3', 'Unspecified range'],
    ['::1', 'IPv6 loopback'],
    ['fc00::1', 'IPv6 unique local (fc)'],
    ['fd12::1', 'IPv6 unique local (fd)'],
    ['fe80::1', 'IPv6 link-local'],
  ])('blocks %s (%s)', (ip) => {
    expect(isPrivateIp(ip)).toBe(true);
  });

  test.each([
    ['8.8.8.8', 'Google DNS'],
    ['104.18.38.143', 'Cloudflare'],
    ['142.250.109.101', 'Google'],
    ['172.15.255.255', 'Just below Class B private range'],
    ['172.32.0.1', 'Just above Class B private range'],
    ['192.167.1.1', 'Not 192.168.x'],
    ['11.0.0.1', 'Not 10.x'],
    ['2001:db8::1', 'IPv6 documentation prefix'],
  ])('allows %s (%s)', (ip) => {
    expect(isPrivateIp(ip)).toBe(false);
  });
});

// ── executeHttpRequest SSRF blocking ────────────────────────────────

// Mock dns/promises to control resolved IPs without real DNS lookups
jest.mock('dns/promises', () => ({
  lookup: jest.fn(),
}));

// Mock global fetch to avoid real HTTP requests
const mockFetch = jest.fn();
global.fetch = mockFetch;

const mockedLookup = lookup as jest.MockedFunction<typeof lookup>;

describe('executeHttpRequest', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('blocks requests resolving to loopback', async () => {
    mockedLookup.mockResolvedValue({ address: '127.0.0.1', family: 4 });

    const result = await executeHttpRequest({ url: 'http://evil.com/steal' });

    expect(result.text).toContain('Blocked');
    expect(result.text).toContain('private/internal IP');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test('blocks requests resolving to cloud metadata', async () => {
    mockedLookup.mockResolvedValue({ address: '169.254.169.254', family: 4 });

    const result = await executeHttpRequest({ url: 'http://metadata.internal/latest' });

    expect(result.text).toContain('Blocked');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test('blocks requests resolving to Docker bridge', async () => {
    mockedLookup.mockResolvedValue({ address: '172.17.0.1', family: 4 });

    const result = await executeHttpRequest({ url: 'http://some-service:5432' });

    expect(result.text).toContain('Blocked');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test('returns error on DNS resolution failure', async () => {
    mockedLookup.mockRejectedValue(new Error('ENOTFOUND'));

    const result = await executeHttpRequest({ url: 'http://nonexistent.invalid/path' });

    expect(result.text).toContain('DNS resolution failed');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test('allows requests resolving to public IPs', async () => {
    mockedLookup.mockResolvedValue({ address: '104.18.38.143', family: 4 });
    mockFetch.mockResolvedValue({
      status: 200,
      text: () => Promise.resolve('OK'),
      headers: new Headers({ 'content-type': 'text/plain' }),
    });

    const result = await executeHttpRequest({ url: 'https://api.dexscreener.com/tokens' });

    expect(result.text).toContain('HTTP 200');
    expect(mockFetch).toHaveBeenCalled();
  });

  test('rejects non-http/https schemes', async () => {
    const result = await executeHttpRequest({ url: 'file:///etc/passwd' });

    expect(result.text).toContain('Invalid URL scheme');
    expect(mockedLookup).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
