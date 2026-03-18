// ============================================
// tools/httpRequest.ts — Make HTTP GET/POST to any URL
// ============================================
// Includes SSRF protection: resolves the hostname to an IP address and blocks
// requests to private/internal ranges (loopback, link-local, RFC 1918, cloud
// metadata endpoints). This prevents the LLM from being tricked via prompt
// injection into probing internal infrastructure.

import { lookup } from 'dns/promises';

import { HTTP_TIMEOUT } from '../config';

/**
 * Check if an IP address belongs to a private, loopback, or link-local range.
 *
 * Blocks RFC 1918 private ranges, loopback (127.x), link-local (169.254.x —
 * used by cloud metadata services like AWS/GCP/Hetzner), and IPv6 equivalents.
 *
 * NOTE: There's a small TOCTOU (time-of-check-time-of-use) window — we resolve
 * DNS, check the IP, then `fetch()` resolves DNS again internally. A sophisticated
 * attacker controlling a DNS server could return different IPs on consecutive
 * lookups (DNS rebinding). This is a narrow attack vector — it requires the
 * attacker to own a DNS server and the token website to point at it. For our
 * threat model (scammy token sites), this check catches 99.9% of SSRF attempts.
 */
export const isPrivateIp = (ip: string): boolean => {
  // IPv4 loopback (127.0.0.0/8)
  if (ip.startsWith('127.')) return true;
  // IPv4 Class A private (10.0.0.0/8)
  if (ip.startsWith('10.')) return true;
  // IPv4 Class C private (192.168.0.0/16)
  if (ip.startsWith('192.168.')) return true;
  // IPv4 link-local (169.254.0.0/16) — cloud metadata lives at 169.254.169.254
  if (ip.startsWith('169.254.')) return true;
  // IPv4 unspecified (0.0.0.0/8)
  if (ip.startsWith('0.')) return true;
  // IPv6 loopback
  if (ip === '::1') return true;
  // IPv6 unique local (fc00::/7)
  if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
  // IPv6 link-local (fe80::/10)
  if (ip.startsWith('fe80:')) return true;

  // IPv4 Class B private (172.16.0.0/12 — 172.16.x to 172.31.x)
  if (ip.startsWith('172.')) {
    const second = Number.parseInt(ip.split('.')[1], 10);
    if (second >= 16 && second <= 31) return true;
  }

  return false;
};

// Execute the "http_request" tool — make an HTTP request.
// Returns status code + response body (truncated to 8KB).
export async function executeHttpRequest(toolInput: Record<string, unknown>): Promise<{ text: string }> {
  const url = toolInput.url as string;
  const method = (toolInput.method as string) || 'GET';
  const body = toolInput.body as string | undefined;

  // Declare timeout outside try so the finally block can always clean it up.
  // Without this, if fetch() throws (DNS failure, network error), the abort
  // timer stays in the event loop — a small but accumulating resource leak.
  let timeout: ReturnType<typeof setTimeout> | undefined;

  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return { text: `Invalid URL scheme. Only http/https allowed.` };
    }

    // SSRF guard: resolve hostname to IP and block private/internal ranges.
    // Prevents the LLM from being tricked (via prompt injection in page content)
    // into probing internal services, cloud metadata, or localhost endpoints.
    // This runs server-side (Node.js fetch), not in the browser container, so
    // Docker network isolation doesn't protect this code path.
    try {
      const { address } = await lookup(parsed.hostname);
      if (isPrivateIp(address)) {
        return { text: `Blocked: ${parsed.hostname} resolves to a private/internal IP.` };
      }
    } catch {
      return { text: `DNS resolution failed for ${parsed.hostname}.` };
    }

    const controller = new AbortController();
    timeout = setTimeout(() => controller.abort(), HTTP_TIMEOUT);

    const options: RequestInit = { method, signal: controller.signal };
    if (body && method === 'POST') {
      options.body = body;
      options.headers = { 'Content-Type': 'application/json' };
    }

    const res = await fetch(url, options);
    const responseBody = await res.text();
    const truncated = responseBody.slice(0, 8000);

    let text = `\
HTTP ${res.status} ${method} ${parsed.pathname}
Headers: content-type=${res.headers.get('content-type') || 'unknown'}
Body (${responseBody.length} chars, truncated to 8KB):\n${truncated}`;

    if (res.status === 404) {
      text += '\nEndpoint not found. Try checking the page source or docs for the correct API path.';
    } else if (res.status === 401 || res.status === 403) {
      text += '\nAuthentication required. Try connecting the wallet or authenticating first.';
    }

    return { text };
  } catch (err: any) {
    return { text: `HTTP ${method} failed for ${url}: ${err.message}` };
  } finally {
    // Always clear the abort timeout — even if fetch() threw, the timer must
    // be cleaned up to prevent event loop leaks across many endpoint probes.
    if (timeout) clearTimeout(timeout);
  }
}
