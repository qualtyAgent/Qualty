// ============================================
// preflight.ts — Deterministic site analysis (no LLM)
// ============================================
// Extracts tech signals, nav links, known endpoints, and auth hints
// from the page WITHOUT any LLM calls. Gives the Strategist a head start.

// Playwright Page type
import { Page } from 'playwright';

// Internal types and logger
import { PreflightReport } from './types';
import { VerifyLogger } from './logger';
import { ensureHttps } from './utils/safeUrl';

export async function runPreflight(page: Page, baseUrl: string, vlog: VerifyLogger): Promise<PreflightReport> {
  vlog.section('PREFLIGHT (deterministic)');

  const report: PreflightReport = {
    techSignals: [],
    navLinks: [],
    footerLinks: [],
    knownEndpoints: [],
    authHints: [],
    cloudflare: false,
  };

  // --- Check for Cloudflare ---
  const title = await page.title();
  if (title.toLowerCase().includes('just a moment')) {
    report.cloudflare = true;
    report.authHints.push('cloudflare-challenge');
    vlog.log('Cloudflare challenge detected');
    return report;
  }

  // --- Extract tech signals + nav/footer links + auth hints from DOM ---
  // Runs inside the browser context (page.evaluate). We use a string to
  // avoid TypeScript DOM type issues since the backend tsconfig has no DOM lib.
  const domData = (await page.evaluate(`
    (() => {
      const result = {
        tech: [],
        navLinks: [],
        footerLinks: [],
        authHints: []
      };

      // Tech signals: look for framework-specific markers
      // Next.js injects __NEXT_DATA__ script, React has data-reactroot, Vue has __vue__
      if (document.querySelector("#__next") || document.querySelector("script#__NEXT_DATA__")) result.tech.push("Next.js");
      if (document.querySelector("[data-reactroot]") || document.querySelector("#root")) result.tech.push("React");
      if (document.querySelector("[data-v-]")) result.tech.push("Vue");

      // Check script tags for framework hints
      const scripts = Array.from(document.querySelectorAll("script[src]")).map(s => s.getAttribute("src") || "");
      if (scripts.some(s => s.includes("vite") || s.includes("@vite"))) result.tech.push("Vite");
      if (scripts.some(s => s.includes("webpack"))) result.tech.push("Webpack");
      if (scripts.some(s => s.includes("nuxt"))) result.tech.push("Nuxt");

      // Nav links — all <a> elements inside <nav>
      document.querySelectorAll("nav a[href]").forEach(a => {
        const href = a.getAttribute("href") || "";
        const text = (a.textContent || "").trim().slice(0, 40);
        if (href && text) result.navLinks.push(text + " → " + href);
      });

      // Footer links — all <a> elements inside <footer>
      document.querySelectorAll("footer a[href]").forEach(a => {
        const href = a.getAttribute("href") || "";
        const text = (a.textContent || "").trim().slice(0, 40);
        if (href && text) result.footerLinks.push(text + " → " + href);
      });

      // Auth hints: look for login forms, wallet connect buttons
      if (document.querySelector("input[type='password']") || document.querySelector("[class*='login']")) {
        result.authHints.push("login-form");
      }
      if (document.querySelector("[class*='wallet']") || document.querySelector("[class*='connect']")) {
        result.authHints.push("wallet-connect");
      }

      return result;
    })()
  `)) as { tech: string[]; navLinks: string[]; footerLinks: string[]; authHints: string[] };

  report.techSignals = domData.tech;
  report.navLinks = domData.navLinks.slice(0, 20);
  report.footerLinks = domData.footerLinks.slice(0, 20);
  report.authHints = domData.authHints;

  vlog.log(`Tech: ${report.techSignals.join(', ') || 'none detected'}`);
  vlog.log(`Nav links: ${report.navLinks.length} found`);
  report.navLinks.forEach((l) => vlog.log(`  ${l}`));
  vlog.log(`Footer links: ${report.footerLinks.length} found`);
  vlog.log(`Auth hints: ${report.authHints.join(', ') || 'none'}`);

  // --- Probe common API endpoints with HEAD requests ---
  // Try common paths to discover if the site has an API, GraphQL, OpenAPI docs, etc.
  const parsed = new URL(ensureHttps(baseUrl));
  const endpointsToProbe = [
    '/api',
    '/graphql',
    '/swagger.json',
    '/openapi.json',
    '/sitemap.xml',
    '/api/v1',
    '/api/health',
  ];

  for (const ep of endpointsToProbe) {
    // Declare timeout outside try so finally can always clean it up.
    // Without this, if fetch() throws before returning, the abort timer
    // stays in the event loop — a small leak that accumulates across 7 probes.
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const url = `${parsed.origin}${ep}`;
      const controller = new AbortController();
      timeout = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(url, { method: 'HEAD', signal: controller.signal });
      // Only record if the endpoint exists (not 404/405)
      if (res.status !== 404 && res.status !== 405) {
        report.knownEndpoints.push({ url: ep, status: res.status });
        vlog.log(`Endpoint ${ep}: HTTP ${res.status}`);
      }
    } catch {
      // Timeout or network error — endpoint doesn't exist or is blocked
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  vlog.log(`Preflight complete: ${report.knownEndpoints.length} endpoints found`);
  return report;
}
