// ============================================
// fallbackPlans.ts — Lane-specific deterministic fallback macros
// ============================================
// Runs deterministic "last mile" actions when evidence gates are unmet.

import { BrowserContext, Page } from 'playwright';

import { VERIFY_ENABLE_ACCOUNT_WORKFLOWS, VERIFY_ENABLE_SYNTHETIC_DATA_SEEDING } from './config';
import { ClaimDataDependency } from './dataDependency';
import { VLog } from './logger';
import { executeHttpRequest } from './tools/httpRequest';
import { ClaimType, EvidenceArtifact, ExtractedClaim, InvestigationStats, PreflightReport } from './types';
import { extractDOM } from './utils/domSummary';
import { PageMonitors } from './utils/pageMonitors';

interface FallbackContext {
  page: Page;
  context: BrowserContext;
  claim: ExtractedClaim;
  claimTypes: ClaimType[];
  baseUrl: string;
  preflight: PreflightReport;
  adapterProbeUrls?: string[];
  dataDependency?: ClaimDataDependency;
  evidence: EvidenceArtifact[];
  stats: InvestigationStats;
  vlog: VLog;
  monitors?: PageMonitors;
}

const SAFE_UI_ACTION = /\b(search|check|verify|generate|preview|submit|set|start|run|scan|apply|load|fetch)\b/i;
const RISKY_UI_ACTION = /\b(buy|swap|sell|trade|send|withdraw|deposit|approve|sign|pay|mint)\b/i;
const REALTIME_TRIGGER = /\b(live|stream|feed|activity|refresh|watch|start)\b/i;
const MUTATING_API_INTENT =
  /\b(post|put|patch|delete|create|commit|submit|write|save|mint|swap|trade|withdraw|deposit)\b/i;
const EMPTY_UI_STATE_HINT = new RegExp(
  [
    '\\bno (repositories|repos|results|items|records|projects|entries|commits|activity)( yet)?\\b',
    '\\bempty state\\b',
    '\\b0 results\\b',
  ].join('|'),
  'i',
);

function parseHttpStatus(text: string): number | null {
  const match = text.match(/HTTP\s+(\d{3})/);
  return match ? parseInt(match[1], 10) : null;
}

function hasEmptyStateEvidence(evidence: EvidenceArtifact[]): boolean {
  return evidence.some((e) => EMPTY_UI_STATE_HINT.test(`${e.location} ${e.payload}`));
}

function extractEndpointHints(claim: ExtractedClaim): string[] {
  const joined = `${claim.claim} ${claim.passCondition}`;
  const raw = joined.match(/\/[a-z0-9][a-z0-9/_-]*/gi) ?? [];
  return [...new Set(raw.map((p) => p.trim()))].slice(0, 5);
}

function buildApiCandidates(
  claim: ExtractedClaim,
  baseUrl: string,
  preflight: PreflightReport,
  adapterProbeUrls: string[] = [],
): string[] {
  const base = new URL(baseUrl);
  const exactHints = extractEndpointHints(claim).map((path) => new URL(path, base).toString());
  const preflightKnown = preflight.knownEndpoints.map((e) => e.url);

  const alternates: string[] = [];
  for (const hinted of exactHints) {
    try {
      const parsed = new URL(hinted);
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length > 1) {
        alternates.push(new URL(`/${parts.slice(0, -1).join('/')}`, parsed).toString());
      }
      alternates.push(new URL('/api', parsed).toString());
      alternates.push(new URL('/api/v1', parsed).toString());
    } catch {
      /* ignore malformed paths */
    }
  }

  return [...new Set([...exactHints, ...preflightKnown, ...adapterProbeUrls, ...alternates])].slice(0, 8);
}

async function runApiFallback(ctx: FallbackContext): Promise<void> {
  const candidates = buildApiCandidates(ctx.claim, ctx.baseUrl, ctx.preflight, ctx.adapterProbeUrls);
  const mutatingIntent = MUTATING_API_INTENT.test(`${ctx.claim.claim} ${ctx.claim.passCondition}`.toLowerCase());
  if (candidates.length === 0) {
    ctx.evidence.push({
      type: 'negative',
      stage: 'negative',
      claim_fragment: ctx.claim.claim,
      location: ctx.page.url(),
      payload: 'API fallback skipped: no endpoint hints were discoverable.',
      strength: 'medium',
    });
    return;
  }

  ctx.vlog.log(`[FALLBACK_API] probing ${candidates.length} endpoint candidate(s)`);
  let sawParsedStatus = false;
  let allParsedStatuses404 = true;
  for (const url of candidates) {
    const result = await executeHttpRequest({ url, method: 'GET' });
    const status = parseHttpStatus(result.text);
    ctx.stats.httpRequestAttempts += 1;

    if (status !== null) {
      sawParsedStatus = true;
      if (status !== 404) allParsedStatuses404 = false;
    }

    if (status && status >= 200 && status < 400) {
      if (mutatingIntent) {
        const mutatingPayload =
          `API endpoint reachable via GET (${status}); ` + 'claim requires mutating operation for conclusive proof.';
        ctx.evidence.push({
          type: 'api',
          stage: 'interaction_possible',
          claim_fragment: ctx.claim.claim,
          location: url,
          payload: mutatingPayload,
          strength: 'medium',
        });
      } else {
        ctx.evidence.push({
          type: 'api',
          stage: 'execution_succeeded',
          claim_fragment: ctx.claim.claim,
          location: url,
          payload: `Deterministic API probe success (${status})`,
          strength: 'strong',
        });
      }
      continue;
    }

    if (status === 401 || status === 403) {
      ctx.evidence.push({
        type: 'api',
        stage: 'interaction_possible',
        claim_fragment: ctx.claim.claim,
        location: url,
        payload: `Endpoint exists but requires auth (${status})`,
        strength: 'medium',
      });
      continue;
    }

    if (status === 404) {
      ctx.evidence.push({
        type: 'negative',
        stage: 'negative',
        claim_fragment: ctx.claim.claim,
        location: url,
        payload: 'Deterministic API probe returned 404',
        strength: 'medium',
      });
      continue;
    }

    ctx.evidence.push({
      type: 'negative',
      stage: 'execution_attempted',
      claim_fragment: ctx.claim.claim,
      location: url,
      payload: result.text.slice(0, 300),
      strength: 'weak',
    });
  }

  if (sawParsedStatus && allParsedStatuses404) {
    ctx.evidence.push({
      type: 'negative',
      stage: 'negative',
      claim_fragment: ctx.claim.claim,
      location: ctx.page.url(),
      payload: 'All deterministic API candidates returned 404 (negative proof).',
      strength: 'strong',
    });
  }
}

async function runUiFallback(ctx: FallbackContext): Promise<void> {
  const snapshot = await extractDOM(ctx.page);
  const entries = [...snapshot.refs.entries()];

  const inputEntry = entries.find(([, entry]) => ['textbox', 'searchbox', 'combobox'].includes(entry.role));
  const actionEntry = entries.find(
    ([, entry]) => entry.role === 'button' && SAFE_UI_ACTION.test(entry.name) && !RISKY_UI_ACTION.test(entry.name),
  );

  if (!inputEntry || !actionEntry) {
    let bodyText = '';
    try {
      bodyText = await ctx.page.evaluate(() => {
        const doc = (globalThis as { document?: { body?: { innerText?: string } } }).document;
        const raw = doc?.body?.innerText || '';
        return raw.replace(/\s+/g, ' ').trim().slice(0, 1200);
      });
    } catch {
      // Best-effort context enrichment only.
    }
    const emptyStateMatch = bodyText.match(EMPTY_UI_STATE_HINT);
    const payload = emptyStateMatch
      ? `UI fallback found no safe input+action pair. Dashboard appears empty ("${emptyStateMatch[0]}"), ` +
        'so the required interaction flow cannot be executed.'
      : 'UI fallback could not find a safe input+action pair for activate-then-observe.';
    ctx.evidence.push({
      type: 'negative',
      stage: 'interaction_possible',
      claim_fragment: ctx.claim.claim,
      location: ctx.page.url(),
      payload,
      strength: 'medium',
    });
    return;
  }

  const [inputRef, inputTarget] = inputEntry;
  const [actionRef, actionTarget] = actionEntry;
  ctx.vlog.log(`[FALLBACK_UI] activate-then-observe using ${inputRef} -> ${actionRef}`);

  const beforeUrl = ctx.page.url();
  const networkMark = ctx.monitors?.network.mark();

  const inputLocator = ctx.page
    .getByRole(inputTarget.role as any, { name: inputTarget.name, exact: false })
    .nth(inputTarget.nth);
  await inputLocator.fill('test');

  const actionLocator = ctx.page
    .getByRole(actionTarget.role as any, { name: actionTarget.name, exact: false })
    .nth(actionTarget.nth);
  await actionLocator.click({ timeout: 4000 });
  await ctx.page.waitForTimeout(1200);

  ctx.stats.uiExecutionAttempts += 1;
  ctx.evidence.push({
    type: 'ui',
    stage: 'execution_attempted',
    claim_fragment: ctx.claim.claim,
    location: ctx.page.url(),
    payload: `Fallback activate-then-observe attempted via "${actionTarget.name}"`,
    strength: 'medium',
  });

  const afterUrl = ctx.page.url();
  const apiCalls = networkMark !== undefined ? (ctx.monitors?.network.getNewApiCallsSince(networkMark) ?? []) : [];
  if (afterUrl !== beforeUrl || apiCalls.length > 0) {
    ctx.evidence.push({
      type: 'ui',
      stage: 'execution_succeeded',
      claim_fragment: ctx.claim.claim,
      location: ctx.page.url(),
      payload:
        `UI fallback produced system response ` + `(urlChanged=${afterUrl !== beforeUrl}, apiCalls=${apiCalls.length})`,
      strength: 'strong',
    });
  }
}

async function runDatasetIngressProbe(ctx: FallbackContext): Promise<void> {
  if (ctx.dataDependency?.datasetDependency !== 'required') return;
  if (!hasEmptyStateEvidence(ctx.evidence)) return;

  const accountMode = VERIFY_ENABLE_ACCOUNT_WORKFLOWS ? 'on' : 'off';
  const syntheticMode = VERIFY_ENABLE_SYNTHETIC_DATA_SEEDING ? 'on' : 'off';
  ctx.vlog.log(
    `[FALLBACK_INGRESS] probing producer paths (safe mode; account=${accountMode}, synthetic=${syntheticMode})`,
  );

  const candidates = buildApiCandidates(ctx.claim, ctx.baseUrl, ctx.preflight, ctx.adapterProbeUrls).filter((url) =>
    /\/api\b|commit|repo|repos|create|new|feed|live|activity/i.test(url),
  );

  if (candidates.length === 0) {
    ctx.evidence.push({
      type: 'negative',
      stage: 'interaction_possible',
      claim_fragment: ctx.claim.claim,
      location: ctx.page.url(),
      payload: 'Dataset ingress probe found no deterministic producer endpoints to test.',
      strength: 'medium',
    });
    return;
  }

  let parsedCount = 0;
  let brokenCount = 0;
  let foundCount = 0;
  let blockedCount = 0;

  for (const url of candidates.slice(0, 6)) {
    const result = await executeHttpRequest({ url, method: 'GET' });
    const status = parseHttpStatus(result.text);
    ctx.stats.httpRequestAttempts += 1;

    if (status === null) continue;
    parsedCount++;

    if (status >= 200 && status < 400) {
      foundCount++;
      ctx.evidence.push({
        type: 'api',
        stage: 'interaction_possible',
        claim_fragment: ctx.claim.claim,
        location: url,
        payload: `Producer-path probe reachable (${status})`,
        strength: 'medium',
      });
      continue;
    }

    if (status === 401 || status === 403) {
      foundCount++;
      blockedCount++;
      ctx.evidence.push({
        type: 'api',
        stage: 'interaction_possible',
        claim_fragment: ctx.claim.claim,
        location: url,
        payload: `Producer-path probe requires auth (${status})`,
        strength: 'medium',
      });
      continue;
    }

    if (status === 405) {
      foundCount++;
      ctx.evidence.push({
        type: 'api',
        stage: 'interaction_possible',
        claim_fragment: ctx.claim.claim,
        location: url,
        payload: 'Producer-path probe responded 405 (path exists, method differs)',
        strength: 'medium',
      });
      continue;
    }

    if (status === 404 || status >= 500) {
      brokenCount++;
      ctx.evidence.push({
        type: 'negative',
        stage: 'negative',
        claim_fragment: ctx.claim.claim,
        location: url,
        payload: `Producer-path probe failed with ${status}`,
        strength: 'medium',
      });
    }
  }

  if (parsedCount === 0) {
    ctx.evidence.push({
      type: 'negative',
      stage: 'interaction_possible',
      claim_fragment: ctx.claim.claim,
      location: ctx.page.url(),
      payload: 'Dataset ingress probes returned no parseable HTTP statuses.',
      strength: 'medium',
    });
    return;
  }

  if (foundCount === 0 && brokenCount >= Math.max(2, parsedCount)) {
    ctx.evidence.push({
      type: 'negative',
      stage: 'negative',
      claim_fragment: ctx.claim.claim,
      location: ctx.page.url(),
      payload: 'Deterministic producer-path probes all failed (404/5xx) for this required data flow.',
      strength: 'strong',
    });
    return;
  }

  if (blockedCount > 0 && foundCount === blockedCount && brokenCount === 0) {
    ctx.evidence.push({
      type: 'api',
      stage: 'interaction_possible',
      claim_fragment: ctx.claim.claim,
      location: ctx.page.url(),
      payload: 'Producer path appears to exist but is auth-gated for this run.',
      strength: 'medium',
    });
  }
}

async function runRealtimeFallback(ctx: FallbackContext): Promise<void> {
  ctx.vlog.log('[FALLBACK_REALTIME] wait-and-observe with connection probe');
  const snapshot = await extractDOM(ctx.page);
  const trigger = [...snapshot.refs.values()].find(
    (entry) => entry.role === 'button' && REALTIME_TRIGGER.test(entry.name),
  );

  if (trigger) {
    try {
      const locator = ctx.page.getByRole('button', { name: trigger.name, exact: false }).nth(trigger.nth);
      await locator.click({ timeout: 3000 });
    } catch {
      // Trigger action is optional; continue with observation.
    }
  }

  const networkMark = ctx.monitors?.network.mark();
  await ctx.page.waitForTimeout(10_000);
  ctx.stats.realtimeObservationMs += 10_000;
  ctx.stats.realtimeConnectionProbes += 1;

  const hasWs = ctx.monitors?.network.hasWebSocket() ?? false;
  const apiCalls = networkMark !== undefined ? (ctx.monitors?.network.getNewApiCallsSince(networkMark) ?? []) : [];
  const liveState = await ctx.page.evaluate(() => {
    const doc = (globalThis as { document?: { body?: { innerText?: string } } }).document;
    const text = (doc?.body?.innerText || '').toLowerCase();
    const disconnected = /\bdisconnected|offline|not connected\b/.test(text);
    const waiting =
      /waiting for commits|new commits will appear|no recent activity|no activity yet|waiting for activity/.test(text);
    return { disconnected, waiting };
  });

  // Strong negative for fake "live" pages: disconnected/empty state persists
  // after observation and no realtime transport is connected.
  if (!hasWs && liveState.disconnected && liveState.waiting) {
    ctx.evidence.push({
      type: 'negative',
      stage: 'negative',
      claim_fragment: ctx.claim.claim,
      location: ctx.page.url(),
      payload:
        'Live/realtime UI remained disconnected with empty waiting state after observation; ' +
        'no websocket transport connected.',
      strength: 'strong',
    });
    return;
  }

  if (hasWs || apiCalls.length > 0) {
    ctx.evidence.push({
      type: 'api',
      stage: 'real_output_observed',
      claim_fragment: ctx.claim.claim,
      location: ctx.page.url(),
      payload: `Realtime observation detected signals (websocket=${hasWs}, apiCalls=${apiCalls.length})`,
      strength: 'strong',
    });
    return;
  }

  ctx.evidence.push({
    type: 'negative',
    stage: 'interaction_possible',
    claim_fragment: ctx.claim.claim,
    location: ctx.page.url(),
    payload: 'Realtime fallback observed no live signals after 10 seconds.',
    strength: 'medium',
  });
}

export async function runDeterministicFallbacks(ctx: FallbackContext, lanes: ClaimType[]): Promise<void> {
  let ingressProbeRan = false;
  for (const lane of lanes) {
    if (lane === 'api') {
      await runApiFallback(ctx);
      continue;
    }
    if (lane === 'ui') {
      await runUiFallback(ctx);
      if (!ingressProbeRan) {
        await runDatasetIngressProbe(ctx);
        ingressProbeRan = true;
      }
      continue;
    }
    if (lane === 'realtime') {
      await runRealtimeFallback(ctx);
    }
  }

  if (!ingressProbeRan) {
    await runDatasetIngressProbe(ctx);
  }
}
