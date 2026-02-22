// ============================================
// orchestrator.ts — verifySingleClaim + main verifyClaims export
// ============================================
// Orchestrates the full verification pipeline for all claims.
// Each claim gets its own isolated investigation with the full
// Preflight → Strategist → Investigator → Judge pipeline.

import Anthropic from '@anthropic-ai/sdk';
import { BrowserContext, Page } from 'playwright';

import { LearningRepository } from '../../infrastructure/persistence/repositories/learning.repository';
import { randomId } from '../../utils/random';
import { closePage, getContext } from '../browser/browser.runtime';
import { pickAdapter } from './adapters';
import { callJudge, callOpusAdvisor, callStrategist, isOutputExpected } from './agents';
import { classifyClaimTypes } from './claimClassifier';
import {
  BASE_STEPS,
  CLAIM_STAGGER_MS,
  CLAIM_TIMEOUT,
  EVIDENCE_GATE_MIN_REMAINING_MS,
  JUDGE_RETRY_STEPS,
  MAX_CLAIM_CONCURRENCY,
  OPUS_BONUS_STEPS,
  OPUS_FALLBACK_MIN_REMAINING_MS,
  OPUS_INPUT_COST,
  OPUS_OUTPUT_COST,
  PAGE_LOAD_TIMEOUT,
  REALTIME_EVIDENCE_GATE_MIN_REMAINING_MS,
  SKIP_STRATEGIST,
  SONNET_INPUT_COST,
  SONNET_OUTPUT_COST,
  VERIFY_ENABLE_UNTESTABLE,
  VERIFY_EXPOSE_EXTENDED_FIELDS,
} from './config';
import { CostGovernor } from './costGovernor';
import { ClaimDataDependency, classifyClaimDataDependency } from './dataDependency';
import { applyDependencyAwareVerdicts, ClaimDependencyContext } from './dependencyVerdict';
import { evaluateEvidenceGate, hasMediumOrStrongEvidenceDelta } from './evidenceGate';
import { runDeterministicFallbacks } from './fallbackPlans';
import { evaluateIngressProof, IngressProofState, summarizeIngressProof } from './ingressProof';
import { runInvestigatorLoop } from './investigator';
import { applyRuntimeLaneCorrection } from './laneCorrection';
import { findRelevantLearnings } from './learnings';
// LLM scheduler — all API calls go through this for rate limiting
import { createScheduler, LLMScheduler } from './llmScheduler';
import { ClaimLogger, VerifyLogger, VLog } from './logger';
import { getBrowserAgentMetrics, logStructured } from './metrics';
// Pool for running claim pipelines concurrently
import { PoolResult, runClaimPool } from './pool';
import { evaluatePreconditions } from './preconditionEngine';
import { runPreflight } from './preflight';
import { hasExpectedEvidenceDelta, isExecutableJudgeFeedback } from './retryPolicy';
import {
  analyzeInteractivity,
  ClaimReasonCode,
  ClaimStatus,
  ClaimType,
  ClaimVerdict,
  computeActivationState,
  EMPTY_INVESTIGATION_STATS,
  EvidenceArtifact,
  ExtractedClaim,
  InvestigationStats,
  Learning,
  OpusResponse,
  PreflightReport,
  SingleClaimResult,
  VerificationResult,
} from './types';
import { extractDOM } from './utils/domSummary';
import { ConsoleMonitor, NetworkMonitor, PageMonitors } from './utils/pageMonitors';
import { ensureHttps } from './utils/safeUrl';
import { takeScreenshot } from './utils/screenshot';

interface VerifySingleClaimOptions {
  claimTypes: ClaimType[];
  runId: string;
  costGovernor: CostGovernor;
  adapterHints: string[];
  adapterProbeUrls: string[];
}

function clampConfidence(value: number): number {
  if (Number.isNaN(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return Math.round(value * 100) / 100;
}

function shouldAllowUntestableEmission(): boolean {
  return VERIFY_ENABLE_UNTESTABLE;
}

function shouldExposeExtendedFields(): boolean {
  return VERIFY_EXPOSE_EXTENDED_FIELDS;
}

function mapStatusForFlags(status: ClaimStatus): ClaimStatus {
  if (status === 'untestable' && !shouldAllowUntestableEmission()) {
    return 'inconclusive';
  }
  return status;
}

function mapClaimForFlags(result: ClaimVerdict): ClaimVerdict {
  const mappedStatus = mapStatusForFlags(result.status);
  if (!shouldExposeExtendedFields()) {
    return { claim: result.claim, status: mappedStatus, evidence: result.evidence } as ClaimVerdict;
  }
  return { ...result, status: mappedStatus };
}

function confidenceFromEvidence(status: ClaimStatus, evidence: EvidenceArtifact[]): number {
  const strong = evidence.filter((e) => e.strength === 'strong').length;
  const medium = evidence.filter((e) => e.strength === 'medium').length;
  const negativeStrong = evidence.filter((e) => e.type === 'negative' && e.strength === 'strong').length;

  if (status === 'verified') return clampConfidence(0.45 + strong * 0.12 + medium * 0.04);
  if (status === 'larp') return clampConfidence(0.4 + negativeStrong * 0.18 + medium * 0.03);
  if (status === 'untestable') return clampConfidence(0.35 + medium * 0.04);
  if (status === 'site_not_functioning') return clampConfidence(0.65 + medium * 0.03);
  return 0.2;
}

function hasStrongNegativeProof(evidence: EvidenceArtifact[]): boolean {
  return evidence.some(
    (e) =>
      e.type === 'negative' && e.strength === 'strong' && (e.stage === 'negative' || e.stage === 'execution_attempted'),
  );
}

function hasStrongPositiveProof(evidence: EvidenceArtifact[]): boolean {
  return evidence.some(
    (e) => e.strength === 'strong' && (e.stage === 'execution_succeeded' || e.stage === 'real_output_observed'),
  );
}

function hasConclusiveNegativePattern(evidence: EvidenceArtifact[]): boolean {
  const mediumOrStrongNegatives = evidence.filter(
    (e) => (e.type === 'negative' || e.stage === 'negative') && (e.strength === 'medium' || e.strength === 'strong'),
  );
  return mediumOrStrongNegatives.length >= 3;
}

function hasConclusiveNegativeWithoutPositive(evidence: EvidenceArtifact[]): boolean {
  return (
    (hasStrongNegativeProof(evidence) || hasConclusiveNegativePattern(evidence)) && !hasStrongPositiveProof(evidence)
  );
}

function shouldAllowNegativeProofForDependency(
  dataDependency: ClaimDataDependency,
  ingressProof: IngressProofState | null,
): boolean {
  if (dataDependency.datasetDependency !== 'required') return true;
  return ingressProof?.producerPathBroken === true;
}

function summarizeNegativeEvidence(evidence: EvidenceArtifact[]): string {
  const negativeArtifacts = evidence
    .filter((e) => e.type === 'negative' || e.stage === 'negative')
    .sort((a, b) => (a.strength === 'strong' ? -1 : 0) - (b.strength === 'strong' ? -1 : 0))
    .slice(0, 3);
  if (negativeArtifacts.length === 0) {
    return 'Conclusive negative evidence gathered during deterministic checks.';
  }
  return negativeArtifacts.map((e) => e.payload).join(' | ');
}

function summarizeStrongPositiveEvidence(evidence: EvidenceArtifact[]): string {
  const positiveArtifacts = evidence
    .filter((e) => e.strength === 'strong' && (e.stage === 'execution_succeeded' || e.stage === 'real_output_observed'))
    .slice(0, 3);
  if (positiveArtifacts.length === 0) {
    return 'Strong execution evidence observed during investigation.';
  }
  return positiveArtifacts.map((e) => e.payload).join(' | ');
}

const EMPTY_UI_STATE_HINT = new RegExp(
  [
    '\\bno (repositories|repos|results|items|records|projects|entries|commits|activity)( yet)?\\b',
    '\\bempty state\\b',
    '\\b0 results\\b',
  ].join('|'),
  'i',
);
const API_FAILURE_HINT = /\/api\b|http\s*(4\d\d|5\d\d)|\b404\b|\b401\b|\b403\b|\b500\b/i;
const UNREACHABLE_RETRY_BACKOFF_MS = 1500;
const UNREACHABLE_RETRY_TIMEOUT_MS = 12000;

function getFallbackReasonForError(err: unknown): ClaimReasonCode {
  const message = err instanceof Error ? err.message : String(err);
  if (/rate|429/i.test(message)) return 'RATE_LIMITED';
  return 'SYSTEM_ERROR';
}

function isHardUnreachableSiteError(err: unknown): boolean {
  const message = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    /err_name_not_resolved|enotfound|dns/.test(message) ||
    /err_connection_refused|econnrefused/.test(message) ||
    /err_address_unreachable|ehostunreach|enetunreach/.test(message) ||
    /err_internet_disconnected/.test(message)
  );
}

interface UnreachableRetryCheck {
  persisted: boolean;
  retryError?: string;
}

async function confirmPersistentUnreachable(
  page: Page,
  baseUrl: string,
  initialError: unknown,
  vlog: VLog,
): Promise<UnreachableRetryCheck> {
  if (!isHardUnreachableSiteError(initialError)) return { persisted: false };

  vlog.log(
    `[UNREACHABLE_RETRY] hard-unreachable error detected — retrying after ${UNREACHABLE_RETRY_BACKOFF_MS}ms backoff`,
  );
  try {
    await page.waitForTimeout(UNREACHABLE_RETRY_BACKOFF_MS);
  } catch {
    /* ignore */
  }

  try {
    await page.goto(ensureHttps(baseUrl), {
      waitUntil: 'domcontentloaded',
      timeout: UNREACHABLE_RETRY_TIMEOUT_MS,
    });
    vlog.log('[UNREACHABLE_RETRY] retry navigation succeeded — treating as transient outage');
    return { persisted: false };
  } catch (retryError: any) {
    const retryMessage = retryError?.message || String(retryError);
    const persisted = isHardUnreachableSiteError(retryError);
    vlog.log(
      `[UNREACHABLE_RETRY] retry failed: ${retryMessage} ` +
        `(persistent-hard-unreachable=${persisted ? 'yes' : 'no'})`,
    );
    return { persisted, retryError: retryMessage };
  }
}

function resolveReasonCodeWithPrecedence(
  status: ClaimStatus,
  evidence: EvidenceArtifact[],
  preconditionReason: ClaimReasonCode | null,
  fallbackReason: ClaimReasonCode,
  allowNegativeProofPrecedence: boolean = true,
): ClaimReasonCode {
  if (allowNegativeProofPrecedence && hasConclusiveNegativeWithoutPositive(evidence)) {
    return 'NEGATIVE_PROOF';
  }

  if (preconditionReason === 'ACCESS_BLOCKED') return 'ACCESS_BLOCKED';
  if (preconditionReason === 'AUTH_REQUIRED') return 'AUTH_REQUIRED';
  if (preconditionReason === 'MISSING_PRECONDITION') return 'MISSING_PRECONDITION';

  if (status === 'verified') return 'REAL_OUTPUT_OBSERVED';
  if (status === 'larp') return 'NEGATIVE_PROOF';
  return fallbackReason;
}

function getLaneFallbackMinRemainingMs(lane: ClaimType): number {
  if (lane === 'realtime') return REALTIME_EVIDENCE_GATE_MIN_REMAINING_MS;
  return EVIDENCE_GATE_MIN_REMAINING_MS;
}

function hasFallbackBudgetForAnyUnmetLane(unmetLanes: ClaimType[], remainingMs: number): boolean {
  return unmetLanes.some((lane) => remainingMs >= getLaneFallbackMinRemainingMs(lane));
}

// ============================================
// verifySingleClaim — full orchestration for one claim
// ============================================
// Runs the complete Preflight → Strategist → Investigator → Judge pipeline
// for a single claim, with optional Opus escalation and learning updates.
async function verifySingleClaim(
  page: Page,
  context: BrowserContext,
  claim: ExtractedClaim,
  baseUrl: string,
  learnings: Learning[],
  vlog: VLog, // Accepts both VerifyLogger (unprefixed) and ClaimLogger (auto-prefixed with [CN])
  scheduler: LLMScheduler, // Centralized LLM gateway — all API calls go through this
  cachedPreflight?: PreflightReport, // Hoisted preflight from verifyClaims — skip re-running if provided
  claimTimeout: number = CLAIM_TIMEOUT, // Dynamic time budget for this claim (defaults to global CLAIM_TIMEOUT)
  monitors?: PageMonitors, // Ambient console + network monitors (attached in verifyClaims)
  options?: VerifySingleClaimOptions,
): Promise<SingleClaimResult> {
  const startedAt = Date.now();
  let claimTypes = options?.claimTypes ?? ['ui'];
  let dataDependency = classifyClaimDataDependency(claim, claimTypes);
  let ingressProofState: IngressProofState | null = null;
  const runId = options?.runId ?? 'unknown-run';
  const costGovernor = options?.costGovernor;
  const adapterHints = options?.adapterHints ?? [];
  const adapterProbeUrls = options?.adapterProbeUrls ?? [];

  // Timeout clock starts lazily on first LLM dispatch inside the Investigator.
  // 0 means "not started yet".
  let claimClockStartTime = 0;

  // Cost tracking — split by model AND purpose for granular log output.
  // All Opus categories use the same per-token pricing, but the log shows
  // where the budget went (input unlock vs fallback vs advisor).
  let sonnetInputTokens = 0;
  let sonnetOutputTokens = 0;
  let sonnetCalls = 0;
  // Opus Input Unlock: callOpusInputUnlock mini-loop (from investigator)
  let opusUnlockInputTokens = 0;
  let opusUnlockOutputTokens = 0;
  let opusUnlockCalls = 0;
  // Opus Fallback: Sonnet timeout → Opus retry (from investigator)
  let opusFallbackInputTokens = 0;
  let opusFallbackOutputTokens = 0;
  let opusFallbackCalls = 0;
  // Opus Advisor: callOpusAdvisor escalation (from orchestrator)
  let opusAdvisorInputTokens = 0;
  let opusAdvisorOutputTokens = 0;
  let opusAdvisorCalls = 0;

  // Evidence collected by the Investigator
  const evidence: EvidenceArtifact[] = [];
  const stats: InvestigationStats = { ...EMPTY_INVESTIGATION_STATS };
  let preconditionsMissing: string[] = [];
  let reasonCode: ClaimReasonCode = 'SYSTEM_ERROR';
  let confidence = 0.2;
  let claimEndLogged = false;

  // Opus state
  let opusUsed = false;
  let opusResponse: OpusResponse | null = null;
  let usedLearningIds: string[] = [];

  // Determine if this claim expects an observable output artifact (Copy URL, generate, export, etc.).
  // Used by the Judge override logic — "verified" requires real_output_observed when true.
  const outputExpected = isOutputExpected(claim.passCondition);

  // Auth gate state — set by the Investigator when it hits a login/wallet/paywall wall.
  // Passed to the Judge for the deterministic override (no "verified" without auth bypass).
  let authBlocked = false;
  let authType: string | null = null;
  // Set when any investigator loop exits due to wall-clock timeout.
  // Used to skip expensive retry/escalation work near the end of the claim budget.
  let claimTimedOut = false;

  // Remaining wall-clock time for this claim (ms), clamped to zero.
  const getClaimElapsedMs = (): number => (claimClockStartTime > 0 ? Date.now() - claimClockStartTime : 0);
  const getClaimRemainingMs = (): number => Math.max(0, claimTimeout - getClaimElapsedMs());

  // Shared cost policy helpers (run-level soft/hard caps).
  const syncCostThresholdLogs = (): void => {
    if (!costGovernor) return;
    const threshold = costGovernor.consumeThresholdLogs();
    if (threshold.softCrossed) {
      vlog.log(
        `[COST_GOVERNOR] soft cap reached at $${threshold.snapshot.totalCostUsd.toFixed(4)} ` +
          '— disabling Opus + optional retries',
      );
    }
    if (threshold.hardCrossed) {
      vlog.log(`[COST_GOVERNOR] hard cap reached at $${threshold.snapshot.totalCostUsd.toFixed(4)} — hard-stop mode`);
    }
  };

  const recordSonnetUsage = (inputTokens: number, outputTokens: number): void => {
    if (!costGovernor) return;
    costGovernor.addSonnet(inputTokens, outputTokens);
    syncCostThresholdLogs();
  };

  const recordOpusUsage = (inputTokens: number, outputTokens: number): void => {
    if (!costGovernor) return;
    costGovernor.addOpus(inputTokens, outputTokens);
    syncCostThresholdLogs();
  };

  const softCapReached = (): boolean => (costGovernor ? costGovernor.shouldBlockOpusAndRetry() : false);
  const hardCapReached = (): boolean => (costGovernor ? costGovernor.shouldHardStop() : false);

  // Centralized Opus escalation gate.
  // Skips expensive Opus calls when the claim is already timed out or near timeout.
  const canRunOpusEscalation = (tag: string): boolean => {
    if (softCapReached()) {
      vlog.log(`[${tag}] skipping Opus escalation — disabled by soft cost cap`);
      return false;
    }
    const remainingMs = getClaimRemainingMs();
    if (claimTimedOut || remainingMs <= 0) {
      claimTimedOut = true;
      vlog.log(`[${tag}] skipping Opus escalation — claim timeout reached`);
      return false;
    }
    if (remainingMs < OPUS_FALLBACK_MIN_REMAINING_MS) {
      vlog.log(`\
[${tag}] skipping Opus escalation — only ${Math.round(remainingMs / 1000)}s remaining \
(need ${Math.round(OPUS_FALLBACK_MIN_REMAINING_MS / 1000)}s)`);
      return false;
    }
    return true;
  };

  const shouldSkipOpusEscalation = (tag: string): boolean => {
    if (!hasConclusiveNegativeWithoutPositive(evidence)) return false;
    vlog.log(`[${tag}] skipping Opus escalation — conclusive negative evidence already present`);
    return true;
  };

  const buildClaimResult = (
    status: ClaimStatus,
    evidenceText: string,
    code: ClaimReasonCode,
    confidenceScore: number,
    missing: string[] = [],
  ): SingleClaimResult => {
    const result: ClaimVerdict = {
      claim: claim.claim,
      status,
      evidence: evidenceText,
      reasonCode: code,
      confidence: clampConfidence(confidenceScore),
      ...(missing.length > 0 ? { preconditionsMissing: missing } : {}),
    };

    return {
      result,
      claimTypes,
      reasonCode: code,
      confidence: clampConfidence(confidenceScore),
      preconditionsMissing: missing,
      opusUsed,
      opusResponse: opusResponse || undefined,
      evidence,
      stats: { ...stats },
      durationMs: Date.now() - startedAt,
      sonnetInputTokens,
      sonnetOutputTokens,
      sonnetCalls,
      opusUnlockInputTokens,
      opusUnlockOutputTokens,
      opusUnlockCalls,
      opusFallbackInputTokens,
      opusFallbackOutputTokens,
      opusFallbackCalls,
      opusAdvisorInputTokens,
      opusAdvisorOutputTokens,
      opusAdvisorCalls,
      usedLearningIds,
      authBlocked: authBlocked || undefined,
      authType: authType || undefined,
    };
  };

  const finalizeClaim = (
    status: ClaimStatus,
    evidenceText: string,
    code: ClaimReasonCode,
    confidenceScore: number,
    missing: string[] = [],
  ): SingleClaimResult => {
    if (!claimEndLogged) {
      claimEndLogged = true;
      logStructured(vlog, {
        runId,
        stage: 'claim_end',
        claim: claim.claim,
        status,
        reasonCode: code,
        confidence: clampConfidence(confidenceScore),
        claimTypes,
        evidenceCount: evidence.length,
        stats,
        preconditionsMissing: missing,
      });
    }
    vlog.humanSection('CLAIM RESULT');
    vlog.human(`Claim: ${claim.claim}`);
    vlog.human(`Status: ${status}`);
    vlog.human(`Reason code: ${code}`);
    vlog.human(`Confidence: ${clampConfidence(confidenceScore)}`);
    vlog.human(`Evidence summary: ${evidenceText}`);
    if (missing.length > 0) {
      vlog.human(`Missing preconditions: ${missing.join(' | ')}`);
    }
    vlog.human(`Evidence artifacts captured: ${evidence.length}`);
    vlog.human(
      `Deterministic stats: httpRequests=${stats.httpRequestAttempts}, uiExecAttempts=${stats.uiExecutionAttempts}, ` +
        `realtimeObserveMs=${stats.realtimeObservationMs}, realtimeProbes=${stats.realtimeConnectionProbes}`,
    );
    return buildClaimResult(status, evidenceText, code, confidenceScore, missing);
  };

  const tryFinalizeStrongPositiveLock = (phase: string): SingleClaimResult | null => {
    if (!hasStrongPositiveProof(evidence)) return null;
    reasonCode = 'REAL_OUTPUT_OBSERVED';
    confidence = confidenceFromEvidence('verified', evidence);
    vlog.log(
      `[SUCCESS_LOCK] strong positive evidence present at ${phase} — terminal verified (skip post-hoc downgrades)`,
    );
    return finalizeClaim('verified', summarizeStrongPositiveEvidence(evidence), reasonCode, confidence);
  };

  try {
    // ---- 1. Navigate to base URL (with same-site reuse) ----
    vlog.section(`CLAIM: "${claim.claim}"`);
    vlog.humanSection('CLAIM START');
    vlog.human(`Claim: ${claim.claim}`);
    vlog.human(`Pass condition: ${claim.passCondition}`);
    vlog.human(`Initial lanes: ${claimTypes.join(', ')}`);
    logStructured(vlog, { runId, stage: 'claim_start', claim: claim.claim, claimTypes });
    vlog.log(
      `[DATA_DEP] datasetDependency=${dataDependency.datasetDependency} ` +
        `ingressExpected=${dataDependency.ingressExpected} ` +
        `hints=${dataDependency.ingressKindHints.join(',')}`,
    );
    vlog.human(
      `Data dependency: dataset=${dataDependency.datasetDependency}, ` +
        `ingressExpected=${dataDependency.ingressExpected}, ` +
        `hints=${dataDependency.ingressKindHints.join(', ') || 'none'}`,
    );

    const parsed = new URL(ensureHttps(baseUrl));

    // Check if the browser is already on the same hostname at the base URL.
    // If so, skip the full page.goto() to save 3-5s per claim.
    // Only navigate if we're on a different host or a deep sub-page.
    let currentHost = '';
    try {
      currentHost = new URL(page.url()).hostname;
    } catch {
      /* ignore */
    }
    const alreadyOnBase = currentHost === parsed.hostname && page.url() === parsed.href;

    if (alreadyOnBase) {
      vlog.log(`Same-site reuse: already at ${parsed.href} — skipping navigation`);
    } else {
      vlog.log(`Navigating to base URL: ${baseUrl}`);
      await page.goto(parsed.href, { waitUntil: 'domcontentloaded', timeout: PAGE_LOAD_TIMEOUT });
    }

    // Freeze animations for stable screenshots.
    // Each claim page navigates independently, so CSS must be injected
    // after navigation — page.goto() replaces the DOM and destroys any
    // previously injected <style> tags (including from setupClaimPage).
    await page.addStyleTag({
      content: `\
*, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }`,
    });
    await page.waitForTimeout(300);

    // ---- 2. Preflight analysis ----
    // Use cached preflight from verifyClaims() if available (same site, already ran once).
    // Only run fresh preflight for the first claim or standalone calls.
    const preflight = cachedPreflight ?? (await runPreflight(page, baseUrl, vlog));

    // If Cloudflare blocks access, return inconclusive immediately
    if (preflight.cloudflare) {
      reasonCode = 'ACCESS_BLOCKED';
      confidence = 0.9;
      preconditionsMissing = ['Access blocked by Cloudflare challenge'];
      return finalizeClaim(
        'untestable',
        'Website behind Cloudflare protection — could not access',
        reasonCode,
        confidence,
        preconditionsMissing,
      );
    }

    // ---- 2b. Deterministic precondition baseline ----
    ingressProofState = evaluateIngressProof({
      claim,
      claimTypes,
      dataDependency,
      evidence,
      preflight,
      stats,
    });
    vlog.log(`[INGRESS_PROOF] baseline ${summarizeIngressProof(ingressProofState)}`);
    const preconditionBaseline = evaluatePreconditions({
      claim,
      claimTypes,
      preflight,
      authBlocked: false,
      authType: null,
      evidence,
      dataDependency,
      ingressProof: ingressProofState,
    });
    if (preconditionBaseline.missing.length > 0) {
      preconditionsMissing = [...preconditionBaseline.missing];
      vlog.log(`[PRECONDITION] baseline missing prerequisites: ${preconditionsMissing.join(' | ')}`);
    }

    // ---- 3. Screenshot + DOM for Strategist ----
    // extractDOM now returns a SnapshotResult with full/compact/refs/hash.
    // The Strategist and Judge receive the full annotated YAML with [ref=@eN] markers.
    const [initialScreenshot, initialSnapshot] = await Promise.all([takeScreenshot(page), extractDOM(page)]);
    const initialDOM = initialSnapshot.full;

    // Log aria snapshot info — helps debug what the LLM sees on the page
    const snapshotLines = initialDOM.split('\n').length;
    const snapshotChars = initialDOM.length;
    const isTruncated = initialDOM.includes('[... truncated');
    const isUnavailable = initialDOM.includes('[aria snapshot unavailable]');
    vlog.log(`\
Aria snapshot: ${snapshotChars} chars, ${snapshotLines} lines, ${initialSnapshot.refs.size} interactive refs, \
hash=${initialSnapshot.hash}${isTruncated ? ' (TRUNCATED)' : ''}${isUnavailable ? ' (UNAVAILABLE)' : ''}`);
    // Log a compact preview — first 5 meaningful YAML lines (skip Page/URL header)
    const snapshotPreview = initialDOM
      .split('\n')
      .filter((l) => l.startsWith('- ') || l.startsWith('  - '))
      .slice(0, 5)
      .join('\n');
    if (snapshotPreview) vlog.log(`Snapshot preview:\n${snapshotPreview}`);

    // ---- 4. Find relevant learnings ----
    const relevantLearnings = findRelevantLearnings(claim.claim, learnings);
    usedLearningIds = relevantLearnings.map((l) => l.id);
    if (relevantLearnings.length > 0) {
      vlog.log(`Relevant learnings: ${relevantLearnings.map((l) => l.site_pattern).join(', ')}`);
    }

    // ---- 4b. Stale UI short-circuit ----
    // This short-circuit should trigger only for truly barren pages.
    // Conservative policy: if there are meaningful actions/nav signals, auth hints,
    // or any API/WebSocket traffic, do NOT stale-short-circuit.
    // False positives here are expensive for accuracy, so we bias toward investigating.
    // Hoist strategy + investigatorResult declarations so they're accessible
    // in the retry path below. In the stale UI path they stay at defaults.
    let strategy: string = '';
    let investigatorResult: Awaited<ReturnType<typeof runInvestigatorLoop>> | null = null;

    const initialInteractivity = analyzeInteractivity(initialSnapshot.refs);
    const baseStaleCandidate =
      initialInteractivity.inputCount === 0 &&
      preflight.knownEndpoints.length === 0 &&
      preflight.techSignals.length === 0;

    let initialApiCalls = monitors?.network.getApiCalls().length ?? 0;
    let initialWebSocket = monitors?.network.hasWebSocket() ?? false;
    if (baseStaleCandidate && initialApiCalls === 0 && !initialWebSocket) {
      // Give deferred XHR/fetch boot traffic a brief chance to appear.
      await page.waitForTimeout(700);
      initialApiCalls = monitors?.network.getApiCalls().length ?? 0;
      initialWebSocket = monitors?.network.hasWebSocket() ?? false;
    }

    const hasMeaningfulActions = initialInteractivity.actionCount > 0;
    const hasDenseNavigation = initialInteractivity.navigationCount > 6;
    const hasAuthHints = preflight.authHints.length > 0;
    const hasObservedNetworkActivity = initialApiCalls > 0 || initialWebSocket;

    const isStaleUI =
      baseStaleCandidate &&
      !hasMeaningfulActions &&
      !hasDenseNavigation &&
      !hasAuthHints &&
      !hasObservedNetworkActivity;

    if (isStaleUI) {
      // No inputs to fill, no API endpoints, no JS framework → static HTML page.
      // No point running the Investigator — it would just scroll around reading text.
      vlog.section('STALE UI SHORT-CIRCUIT');
      vlog.log(
        `Skipping Investigator — inputs=${initialInteractivity.inputCount} ` +
          `actions=${initialInteractivity.actionCount} nav=${initialInteractivity.navigationCount} ` +
          `endpoints=${preflight.knownEndpoints.length} tech=${preflight.techSignals.length} ` +
          `apiCalls=${initialApiCalls} ws=${initialWebSocket ? 1 : 0}`,
      );

      // Inject strong negative evidence — deterministic, no LLM needed
      evidence.push({
        type: 'negative',
        stage: 'negative',
        claim_fragment: claim.claim,
        location: page.url(),
        payload:
          'Stale UI detected: no inputs, no meaningful action controls, sparse navigation, ' +
          'no discovered endpoints/tech signals, and no observed API/WebSocket activity. ' +
          'Page appears static/hardcoded with no executable workflow.',
        strength: 'strong',
      });
    } else {
      // ---- 5. Call Strategist (or bypass with raw preflight) ----
      // When SKIP_STRATEGIST is true, pass raw preflight + learnings directly
      // to the Investigator instead of making an LLM call. Saves ~$0.022 + 12s.
      if (SKIP_STRATEGIST) {
        // Build raw context from preflight + learnings — same data the Strategist
        // would have read, but without the LLM synthesis step. The Investigator's
        // 66-line system prompt already contains detailed activation instructions,
        // input acquisition ladder, and evidence rules.
        const preflightText = [
          `Tech: ${preflight.techSignals.join(', ') || 'unknown'}`,
          `Nav links: ${preflight.navLinks.join(' | ') || 'none'}`,
          `Footer links: ${preflight.footerLinks.join(' | ') || 'none'}`,
          `Known endpoints: ${preflight.knownEndpoints.map((e) => `${e.url} (HTTP ${e.status})`).join(', ') || 'none'}`,
          `Auth hints: ${preflight.authHints.join(', ') || 'none'}`,
          `Cloudflare: ${preflight.cloudflare ? 'YES — may be blocked' : 'no'}`,
        ].join('\n');

        const learningsText =
          relevantLearnings.length > 0
            ? relevantLearnings.map((l) => `- Pattern: "${l.site_pattern}" | Solution: ${l.solution}`).join('\n')
            : 'No relevant learnings.';

        const laneText = `CLAIM LANES: ${claimTypes.join(', ')}`;
        const adapterText =
          adapterHints.length > 0
            ? `ADAPTER HINTS:\n${adapterHints.map((h) => `- ${h}`).join('\n')}`
            : 'ADAPTER HINTS:\n- none';
        const probeText =
          adapterProbeUrls.length > 0
            ? `ADAPTER PROBES:\n${adapterProbeUrls.map((u) => `- ${u}`).join('\n')}`
            : 'ADAPTER PROBES:\n- none';

        strategy = `\
PREFLIGHT REPORT:\n${preflightText}\n\nLEARNINGS:\n${learningsText}\n\n${laneText}\n\n${adapterText}\n\n${probeText}`;
        vlog.section('STRATEGIST (skipped — raw preflight)');
        vlog.log(`Passing raw preflight + ${relevantLearnings.length} learnings directly to Investigator`);
      } else {
        const strategistResult = await callStrategist(
          claim,
          initialScreenshot,
          initialDOM,
          preflight,
          relevantLearnings,
          vlog,
          scheduler,
        );
        sonnetInputTokens += strategistResult.inputTokens;
        sonnetOutputTokens += strategistResult.outputTokens;
        sonnetCalls++;
        recordSonnetUsage(strategistResult.inputTokens, strategistResult.outputTokens);

        const laneText = `Claim lanes: ${claimTypes.join(', ')}`;
        const adapterText = adapterHints.length > 0 ? `Adapter hints: ${adapterHints.join(' | ')}` : '';
        const probeText = adapterProbeUrls.length > 0 ? `Adapter probes: ${adapterProbeUrls.join(' | ')}` : '';
        strategy = [strategistResult.strategy, laneText, adapterText, probeText].filter(Boolean).join('\n');
      }

      // ---- 6. Investigator loop (first run) ----
      vlog.section('INVESTIGATOR (first run)');
      investigatorResult = await runInvestigatorLoop(
        page,
        context,
        claim,
        strategy,
        evidence,
        BASE_STEPS,
        claimClockStartTime,
        [],
        vlog,
        scheduler,
        claimTimeout,
        monitors,
        { allowOpusFallback: !softCapReached() && !hardCapReached() },
      );
      // Split tokens by model AND purpose — Sonnet steps go to Sonnet,
      // Opus input unlock and fallback go to their respective categories.
      sonnetInputTokens += investigatorResult.sonnetInputTokens;
      sonnetOutputTokens += investigatorResult.sonnetOutputTokens;
      sonnetCalls += investigatorResult.sonnetLlmCalls;
      opusUnlockInputTokens += investigatorResult.opusUnlockInputTokens;
      opusUnlockOutputTokens += investigatorResult.opusUnlockOutputTokens;
      opusUnlockCalls += investigatorResult.opusUnlockCalls;
      opusFallbackInputTokens += investigatorResult.opusFallbackInputTokens;
      opusFallbackOutputTokens += investigatorResult.opusFallbackOutputTokens;
      opusFallbackCalls += investigatorResult.opusFallbackCalls;
      recordSonnetUsage(investigatorResult.sonnetInputTokens, investigatorResult.sonnetOutputTokens);
      recordOpusUsage(
        investigatorResult.opusUnlockInputTokens + investigatorResult.opusFallbackInputTokens,
        investigatorResult.opusUnlockOutputTokens + investigatorResult.opusFallbackOutputTokens,
      );
      stats.httpRequestAttempts += investigatorResult.stats.httpRequestAttempts;
      stats.uiExecutionAttempts += investigatorResult.stats.uiExecutionAttempts;
      stats.realtimeObservationMs += investigatorResult.stats.realtimeObservationMs;
      stats.realtimeConnectionProbes += investigatorResult.stats.realtimeConnectionProbes;

      // Capture auth gate state from the Investigator — passed to Judge for override logic
      if (investigatorResult.authBlocked) {
        authBlocked = true;
        authType = investigatorResult.authType;
      }
      claimClockStartTime = investigatorResult.claimClockStartTime;
      claimTimedOut = claimTimedOut || investigatorResult.timedOut;

      // ---- 7. Handle Opus escalation if requested ----
      if (investigatorResult.guidanceRequested) {
        if (!shouldSkipOpusEscalation('OPUS_GUIDANCE') && canRunOpusEscalation('OPUS_GUIDANCE')) {
          try {
            const opusResult = await callOpusAdvisor(
              claim,
              evidence,
              investigatorResult.guidanceTried,
              investigatorResult.guidanceStuckReason,
              page.url(),
              vlog,
              scheduler,
            );
            opusUsed = true;
            opusAdvisorInputTokens += opusResult.inputTokens;
            opusAdvisorOutputTokens += opusResult.outputTokens;
            opusAdvisorCalls++;
            recordOpusUsage(opusResult.inputTokens, opusResult.outputTokens);
            opusResponse = opusResult.response;

            // If Opus recommends a verdict, we'll pass it to the Judge (advisory only)
            // If Opus has a strategy, give the Investigator more steps with guidance
            if (opusResponse.strategy && !opusResponse.verdict_recommendation) {
              vlog.section('INVESTIGATOR (post-Opus guidance)');
              // Inject Opus guidance into the conversation
              const guidanceMessage: Anthropic.Messages.MessageParam = {
                role: 'user',
                content: `\
EXPERT GUIDANCE: ${opusResponse.strategy}

Suggested steps:\n${opusResponse.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}

Continue your investigation following this guidance.`,
              };
              const extendedMessages = [...investigatorResult.messages, guidanceMessage];

              const postOpusResult = await runInvestigatorLoop(
                page,
                context,
                claim,
                strategy,
                evidence,
                OPUS_BONUS_STEPS,
                claimClockStartTime,
                extendedMessages,
                vlog,
                scheduler,
                claimTimeout,
                monitors,
                { allowOpusFallback: !softCapReached() && !hardCapReached() },
              );
              sonnetInputTokens += postOpusResult.sonnetInputTokens;
              sonnetOutputTokens += postOpusResult.sonnetOutputTokens;
              sonnetCalls += postOpusResult.sonnetLlmCalls;
              opusUnlockInputTokens += postOpusResult.opusUnlockInputTokens;
              opusUnlockOutputTokens += postOpusResult.opusUnlockOutputTokens;
              opusUnlockCalls += postOpusResult.opusUnlockCalls;
              opusFallbackInputTokens += postOpusResult.opusFallbackInputTokens;
              opusFallbackOutputTokens += postOpusResult.opusFallbackOutputTokens;
              opusFallbackCalls += postOpusResult.opusFallbackCalls;
              recordSonnetUsage(postOpusResult.sonnetInputTokens, postOpusResult.sonnetOutputTokens);
              recordOpusUsage(
                postOpusResult.opusUnlockInputTokens + postOpusResult.opusFallbackInputTokens,
                postOpusResult.opusUnlockOutputTokens + postOpusResult.opusFallbackOutputTokens,
              );
              stats.httpRequestAttempts += postOpusResult.stats.httpRequestAttempts;
              stats.uiExecutionAttempts += postOpusResult.stats.uiExecutionAttempts;
              stats.realtimeObservationMs += postOpusResult.stats.realtimeObservationMs;
              stats.realtimeConnectionProbes += postOpusResult.stats.realtimeConnectionProbes;
              claimClockStartTime = postOpusResult.claimClockStartTime;
              claimTimedOut = claimTimedOut || postOpusResult.timedOut;
              investigatorResult = postOpusResult;
            }
          } catch (opusErr: any) {
            const opusErrorMessage = opusErr?.message || String(opusErr);
            vlog.log(`[OPUS_GUIDANCE] advisor failed: ${opusErrorMessage} — continuing without Opus guidance`);
          }
        }
      }

      // ---- 7b. Ambient monitor summary — inject before Judge ----
      // Append high-level signals from the passive console + network monitors.
      // WebSocket detection is strong positive evidence of live/real-time functionality.
      // Excessive console errors suggest a broken app.
      if (monitors) {
        if (monitors.network.hasWebSocket()) {
          evidence.push({
            type: 'api',
            stage: 'real_output_observed',
            claim_fragment: claim.claim,
            location: page.url(),
            payload: 'Active WebSocket connection detected — live data streaming confirmed',
            strength: 'strong',
          });
          vlog.log(`[MONITOR] WebSocket connection detected — strong positive signal`);
        }
        // Only flag excessive errors (>5) — a few console warnings are normal
        const totalConsoleErrors = monitors.console
          .getErrors()
          .filter((e) => e.type === 'error' || e.type === 'pageerror');
        if (totalConsoleErrors.length > 5) {
          evidence.push({
            type: 'negative',
            stage: 'execution_attempted',
            claim_fragment: claim.claim,
            location: page.url(),
            payload: `${totalConsoleErrors.length} console errors during investigation: ${totalConsoleErrors
              .slice(0, 3)
              .map((e) => e.text.slice(0, 80))
              .join('; ')}`,
            strength: 'medium',
          });
          vlog.log(`[MONITOR] ${totalConsoleErrors.length} console errors detected — possible broken app`);
        }
      }
    } // end of non-stale-UI path (else block from step 4b)

    // Success lock: once we have strong execution proof, this claim is terminally
    // verified. Skip lane correction, evidence gate, precondition downgrades,
    // judge retry loops, and any later cross-claim dependency adjustments.
    const lockedAfterInvestigation = tryFinalizeStrongPositiveLock('post-investigation');
    if (lockedAfterInvestigation) return lockedAfterInvestigation;

    // Runtime lane correction from observed evidence/stats.
    // This expands lanes conservatively when real signals disagree with
    // initial text-only classification.
    const laneCorrection = applyRuntimeLaneCorrection(claimTypes, evidence, stats, monitors, {
      remainingMs: getClaimRemainingMs(),
    });
    if (laneCorrection.added.length > 0) {
      claimTypes = laneCorrection.lanes;
      vlog.log(
        `[LANE_CORRECTION] added lanes: ${laneCorrection.added.join(', ')} ` +
          `(${laneCorrection.signals.join(' | ')}) -> ${claimTypes.join(', ')}`,
      );
      dataDependency = classifyClaimDataDependency(claim, claimTypes);
      vlog.log(
        `[DATA_DEP] reclassified after lane correction: ${dataDependency.datasetDependency} ` +
          `(hints=${dataDependency.ingressKindHints.join(',')})`,
      );
    }

    // ---- 7c. Post-investigation preconditions + evidence gate ----
    ingressProofState = evaluateIngressProof({
      claim,
      claimTypes,
      dataDependency,
      evidence,
      preflight,
      stats,
    });
    vlog.log(`[INGRESS_PROOF] post-investigation ${summarizeIngressProof(ingressProofState)}`);
    const postPreconditions = evaluatePreconditions({
      claim,
      claimTypes,
      preflight,
      authBlocked,
      authType,
      evidence,
      dataDependency,
      ingressProof: ingressProofState,
    });
    if (postPreconditions.missing.length > 0) {
      preconditionsMissing = [...new Set([...preconditionsMissing, ...postPreconditions.missing])];
    }

    const activation = computeActivationState(evidence);

    let gate = evaluateEvidenceGate(claimTypes, evidence, stats);
    if (!gate.met) {
      vlog.log(`[EVIDENCE_GATE] unmet: ${gate.unmetRules.join(' | ')}`);
      const remainingMs = getClaimRemainingMs();
      const fallbackEligibleLanes = gate.unmetLanes.filter(
        (lane) => remainingMs >= getLaneFallbackMinRemainingMs(lane),
      );
      if (fallbackEligibleLanes.length > 0) {
        const beforeFallbackEvidence = evidence.length;
        await runDeterministicFallbacks(
          {
            page,
            context,
            claim,
            claimTypes,
            baseUrl,
            preflight,
            adapterProbeUrls,
            dataDependency,
            evidence,
            stats,
            vlog,
            monitors,
          },
          fallbackEligibleLanes,
        );
        vlog.log(
          `[EVIDENCE_GATE] deterministic fallback added ${evidence.length - beforeFallbackEvidence} artifact(s) ` +
            `(lanes=${fallbackEligibleLanes.join(', ')})`,
        );
        gate = evaluateEvidenceGate(claimTypes, evidence, stats);
      } else {
        vlog.log(
          `[EVIDENCE_GATE] skipping fallback — insufficient remaining time (${remainingMs}ms) ` +
            `for unmet lanes: ${gate.unmetLanes.join(', ')}`,
        );
      }
    }

    ingressProofState = evaluateIngressProof({
      claim,
      claimTypes,
      dataDependency,
      evidence,
      preflight,
      stats,
    });
    vlog.log(`[INGRESS_PROOF] post-fallback ${summarizeIngressProof(ingressProofState)}`);
    const allowNegativeProofFastPath = shouldAllowNegativeProofForDependency(dataDependency, ingressProofState);

    // Strong-negative fast path: if we already have decisive negative proof and
    // no competing strong-positive proof, finalize immediately as larp.
    if (allowNegativeProofFastPath && hasStrongNegativeProof(evidence) && !hasStrongPositiveProof(evidence)) {
      reasonCode = resolveReasonCodeWithPrecedence(
        'larp',
        evidence,
        postPreconditions.reasonCode,
        'NEGATIVE_PROOF',
        allowNegativeProofFastPath,
      );
      confidence = confidenceFromEvidence('larp', evidence);
      const strongestNegative = summarizeNegativeEvidence(evidence);
      return finalizeClaim('larp', strongestNegative, reasonCode, confidence, preconditionsMissing);
    }

    // Medium/strong aggregate negatives are also conclusive when no strong positives exist.
    // This aligns hard-cap behavior with investigator early-exit logic and avoids
    // downgrading conclusive larp findings to untestable.
    if (allowNegativeProofFastPath && hasConclusiveNegativePattern(evidence) && !hasStrongPositiveProof(evidence)) {
      reasonCode = resolveReasonCodeWithPrecedence(
        'larp',
        evidence,
        postPreconditions.reasonCode,
        'NEGATIVE_PROOF',
        allowNegativeProofFastPath,
      );
      confidence = confidenceFromEvidence('larp', evidence);
      const negativeSummary = summarizeNegativeEvidence(evidence);
      return finalizeClaim('larp', negativeSummary, reasonCode, confidence, preconditionsMissing);
    }

    if (hardCapReached() && !activation.hasSuccessOrRealOutput) {
      reasonCode = 'TIME_BUDGET_EXHAUSTED';
      confidence = confidenceFromEvidence('untestable', evidence);
      return finalizeClaim(
        'untestable',
        'Hard cost cap reached before conclusive evidence; claim ended safely.',
        reasonCode,
        confidence,
        preconditionsMissing,
      );
    }

    if (!gate.met || evidence.length === 0) {
      const lockedAtGate = tryFinalizeStrongPositiveLock('evidence-gate');
      if (lockedAtGate) return lockedAtGate;

      if (evidence.length === 0) {
        getBrowserAgentMetrics().incZeroEvidenceJudge();
      }

      // Preconditions can become clearer after deterministic fallback artifacts.
      const refreshedIngressProof = evaluateIngressProof({
        claim,
        claimTypes,
        dataDependency,
        evidence,
        preflight,
        stats,
      });
      ingressProofState = refreshedIngressProof;
      const refreshedPreconditions = evaluatePreconditions({
        claim,
        claimTypes,
        preflight,
        authBlocked,
        authType,
        evidence,
        dataDependency,
        ingressProof: refreshedIngressProof,
      });
      if (refreshedPreconditions.missing.length > 0) {
        preconditionsMissing = [...new Set([...preconditionsMissing, ...refreshedPreconditions.missing])];
      }

      const remainingMs = getClaimRemainingMs();
      const postReason = refreshedPreconditions.reasonCode ?? postPreconditions.reasonCode;
      const hasLaneBudget = hasFallbackBudgetForAnyUnmetLane(gate.unmetLanes, remainingMs);
      const fallbackReason = !hasLaneBudget
        ? ('TIME_BUDGET_EXHAUSTED' as ClaimReasonCode)
        : ((gate.reasonCode || 'INSUFFICIENT_EVIDENCE') as ClaimReasonCode);
      const allowNegativeProofReason = shouldAllowNegativeProofForDependency(dataDependency, refreshedIngressProof);
      if (
        dataDependency.datasetDependency === 'required' &&
        refreshedIngressProof.producerPathBroken &&
        allowNegativeProofReason &&
        !hasStrongPositiveProof(evidence)
      ) {
        reasonCode = resolveReasonCodeWithPrecedence(
          'larp',
          evidence,
          postReason,
          'NEGATIVE_PROOF',
          allowNegativeProofReason,
        );
        confidence = confidenceFromEvidence('larp', evidence);
        const ingressSummary =
          refreshedIngressProof.brokenSignals.length > 0
            ? refreshedIngressProof.brokenSignals.join(' | ')
            : summarizeNegativeEvidence(evidence);
        return finalizeClaim('larp', ingressSummary, reasonCode, confidence, preconditionsMissing);
      }
      reasonCode = resolveReasonCodeWithPrecedence(
        'untestable',
        evidence,
        postReason,
        fallbackReason,
        allowNegativeProofReason,
      );
      confidence = confidenceFromEvidence('untestable', evidence);
      const uiNoActionSignal = evidence.find((e) =>
        /UI fallback could not find a safe input\+action pair/i.test(e.payload),
      );
      const emptyStateSignal = evidence.find((e) => EMPTY_UI_STATE_HINT.test(`${e.location} ${e.payload}`));
      const apiFailureSignal = evidence.find((e) => API_FAILURE_HINT.test(`${e.location} ${e.payload}`));
      const hasApiIntent =
        claimTypes.includes('api') ||
        /api|endpoint|http|request|token|bearer|header|json|graphql|webhook|status code/i.test(
          `${claim.claim} ${claim.passCondition}`,
        ) ||
        evidence.some((e) => e.type === 'api');
      const detailParts: string[] = [];
      if (preconditionsMissing.length > 0) {
        detailParts.push(`Missing prerequisites: ${preconditionsMissing.join('; ')}`);
      } else {
        detailParts.push(`Evidence gate unmet: ${gate.unmetRules.join(' | ') || 'no evidence artifacts'}`);
      }
      if (dataDependency.datasetDependency === 'required') {
        detailParts.push(
          `Data ingress required. Probes: found=${refreshedIngressProof.producerPathFound}, ` +
            `attempted=${refreshedIngressProof.producerPathAttempted}, ` +
            `broken=${refreshedIngressProof.producerPathBroken}, ` +
            `authBlocked=${refreshedIngressProof.producerPathBlockedByAuth}.`,
        );
      }
      if (gate.unmetLanes.includes('ui') && stats.uiExecutionAttempts === 0) {
        detailParts.push(
          'No testable input/action flow was found on the dashboard, so execution could not be attempted.',
        );
      }
      if (emptyStateSignal) {
        detailParts.push(`Empty-state observed: ${emptyStateSignal.payload.slice(0, 140)}`);
      } else if (uiNoActionSignal) {
        detailParts.push(uiNoActionSignal.payload);
      }
      if (apiFailureSignal) {
        detailParts.push(`Backend/API check signal: ${apiFailureSignal.payload.slice(0, 140)}`);
      } else if (hasApiIntent && stats.httpRequestAttempts === 0) {
        detailParts.push('No working backend/API path was discovered to populate or drive this UI during this claim.');
      }
      const detail = detailParts.join(' ');
      return finalizeClaim('untestable', detail, reasonCode, confidence, preconditionsMissing);
    }

    // ---- 8. Judge (first evaluation) ----
    // extractDOM returns SnapshotResult — Judge gets the full annotated YAML
    const [judgeScreenshot, judgeSnapshot] = await Promise.all([takeScreenshot(page), extractDOM(page)]);

    // Compute interactivity analysis from the snapshot's refs Map.
    // Classifies interactive elements into inputs (textbox, searchbox, etc.),
    // actions (button, checkbox, etc.), and navigation (link, tab, etc.).
    // Combined with API call count, this detects stale UI / static sites.
    const interactivity = analyzeInteractivity(judgeSnapshot.refs);
    const apiCallCount = monitors ? monitors.network.getApiCalls().length : -1;
    vlog.log(
      `Interactivity: inputs=${interactivity.inputCount} actions=${interactivity.actionCount} ` +
        `nav=${interactivity.navigationCount} apiCalls=${apiCallCount}`,
    );

    const judgeResult = await callJudge(
      claim,
      evidence,
      judgeScreenshot,
      judgeSnapshot.full,
      false,
      opusResponse,
      vlog,
      scheduler,
      outputExpected,
      authBlocked,
      authType,
      interactivity,
      apiCallCount,
    );
    sonnetInputTokens += judgeResult.inputTokens;
    sonnetOutputTokens += judgeResult.outputTokens;
    sonnetCalls++;
    recordSonnetUsage(judgeResult.inputTokens, judgeResult.outputTokens);

    let finalVerdict = judgeResult.verdict;
    let forcedStatus: ClaimStatus | null = null;
    let forcedEvidenceSummary: string | null = null;

    // ---- 9. Handle Judge retry ----
    // Stale UI pages have nothing to investigate — retry would waste steps scrolling
    // around the same static page with no context. Force larp immediately.
    if (isStaleUI && finalVerdict.status === 'retry') {
      vlog.log("Judge tried 'retry' on stale UI page — forcing 'larp'");
      finalVerdict = {
        status: 'larp',
        evidence: finalVerdict.evidence,
        detail: 'stale ui — no investigation possible',
      };
    }

    if (finalVerdict.status === 'retry') {
      const strongNegativeProof = hasStrongNegativeProof(evidence);
      const strongPositiveProof = hasStrongPositiveProof(evidence);

      // Retry guardrail: when we already have decisive negative proof and no
      // competing strong positive proof, don't spend extra steps on retry.
      if (strongNegativeProof && !strongPositiveProof) {
        forcedStatus = 'larp';
        reasonCode = 'NEGATIVE_PROOF';
        forcedEvidenceSummary = 'Strong negative proof already gathered; retry skipped.';
        vlog.log('[JUDGE_RETRY_GUARD] skipping retry — strong negative proof already present');
      } else if (!finalVerdict.feedback) {
        forcedStatus = 'untestable';
        reasonCode = 'INSUFFICIENT_EVIDENCE';
        forcedEvidenceSummary = 'Judge requested retry but provided no executable guidance.';
      } else if (hardCapReached()) {
        forcedStatus = 'untestable';
        reasonCode = 'TIME_BUDGET_EXHAUSTED';
        forcedEvidenceSummary = 'Retry skipped due to hard cost cap.';
      } else if (softCapReached()) {
        forcedStatus = 'untestable';
        reasonCode = 'INSUFFICIENT_EVIDENCE';
        forcedEvidenceSummary = 'Retry skipped by soft cost cap policy.';
      } else {
        const sanitizedFeedback = finalVerdict.feedback.replace(/@e\d+/g, '[ref removed]');
        const canExecuteRetry = isExecutableJudgeFeedback(sanitizedFeedback);
        const hasDeltaPlan = hasExpectedEvidenceDelta(sanitizedFeedback);
        if (!canExecuteRetry || !hasDeltaPlan) {
          forcedStatus = 'untestable';
          reasonCode = 'INSUFFICIENT_EVIDENCE';
          forcedEvidenceSummary = 'Judge feedback did not map to an executable evidence-delta hypothesis.';
        } else {
          const retryRemainingMs = getClaimRemainingMs();
          if (claimTimedOut || retryRemainingMs <= 0) {
            claimTimedOut = true;
            forcedStatus = 'untestable';
            reasonCode = 'TIME_BUDGET_EXHAUSTED';
            forcedEvidenceSummary = 'Retry skipped — claim timeout reached.';
          } else {
            vlog.section('INVESTIGATOR (Judge retry)');
            vlog.log(`Judge feedback: ${sanitizedFeedback}`);

            // Take a FRESH snapshot before retry steps so the Investigator has current refs.
            vlog.log('Refreshing snapshot before retry steps');
            const retrySnapshot = await extractDOM(page);
            vlog.log(`Retry snapshot: ${retrySnapshot.refs.size} interactive refs, hash=${retrySnapshot.hash}`);

            const feedbackMessage: Anthropic.Messages.MessageParam = {
              role: 'user',
              content: `\
JUDGE FEEDBACK — The Judge reviewed your evidence and needs more:\n${sanitizedFeedback}

Fresh DOM snapshot (refs updated):\n${retrySnapshot.full}

Gather additional evidence addressing this feedback.`,
            };
            const retryMessages = [...(investigatorResult?.messages ?? []), feedbackMessage];
            const evidenceBeforeRetry = [...evidence];

            const retryResult = await runInvestigatorLoop(
              page,
              context,
              claim,
              strategy,
              evidence,
              JUDGE_RETRY_STEPS,
              claimClockStartTime,
              retryMessages,
              vlog,
              scheduler,
              claimTimeout,
              monitors,
              { allowOpusFallback: !softCapReached() && !hardCapReached() },
            );
            sonnetInputTokens += retryResult.sonnetInputTokens;
            sonnetOutputTokens += retryResult.sonnetOutputTokens;
            sonnetCalls += retryResult.sonnetLlmCalls;
            opusUnlockInputTokens += retryResult.opusUnlockInputTokens;
            opusUnlockOutputTokens += retryResult.opusUnlockOutputTokens;
            opusUnlockCalls += retryResult.opusUnlockCalls;
            opusFallbackInputTokens += retryResult.opusFallbackInputTokens;
            opusFallbackOutputTokens += retryResult.opusFallbackOutputTokens;
            opusFallbackCalls += retryResult.opusFallbackCalls;
            recordSonnetUsage(retryResult.sonnetInputTokens, retryResult.sonnetOutputTokens);
            recordOpusUsage(
              retryResult.opusUnlockInputTokens + retryResult.opusFallbackInputTokens,
              retryResult.opusUnlockOutputTokens + retryResult.opusFallbackOutputTokens,
            );
            stats.httpRequestAttempts += retryResult.stats.httpRequestAttempts;
            stats.uiExecutionAttempts += retryResult.stats.uiExecutionAttempts;
            stats.realtimeObservationMs += retryResult.stats.realtimeObservationMs;
            stats.realtimeConnectionProbes += retryResult.stats.realtimeConnectionProbes;
            claimClockStartTime = retryResult.claimClockStartTime;
            claimTimedOut = claimTimedOut || retryResult.timedOut;

            const hasMeaningfulDelta = hasMediumOrStrongEvidenceDelta(evidenceBeforeRetry, evidence);
            if (!hasMeaningfulDelta) {
              getBrowserAgentMetrics().incRetryNoNewEvidence();
              if (hasStrongNegativeProof(evidence) && !hasStrongPositiveProof(evidence)) {
                forcedStatus = 'larp';
                reasonCode = 'NEGATIVE_PROOF';
                forcedEvidenceSummary = 'Retry gathered no new evidence; existing negative proof is conclusive.';
                vlog.log('[JUDGE_RETRY_GUARD] no-delta retry resolved as larp from existing negative proof');
              } else {
                forcedStatus = 'untestable';
                reasonCode = 'INSUFFICIENT_EVIDENCE';
                forcedEvidenceSummary = 'Retry gathered no new medium/strong evidence.';
              }
            } else {
              const [retryJudgeScreenshot, retryJudgeSnapshot] = await Promise.all([
                takeScreenshot(page),
                extractDOM(page),
              ]);

              if (
                !opusUsed &&
                !evidence.some((e) => e.strength === 'strong') &&
                !shouldSkipOpusEscalation('OPUS_AUTO_ESCALATION') &&
                canRunOpusEscalation('OPUS_AUTO_ESCALATION')
              ) {
                vlog.log('Auto-escalating to Opus after retry (no strong evidence)');
                const summary = evidence.map((e) => `${e.type}/${e.strength}: ${e.payload.slice(0, 100)}`).join('; ');
                try {
                  const opusResult = await callOpusAdvisor(
                    claim,
                    evidence,
                    `Investigated and retried. Evidence: ${summary}`,
                    'Judge asked for more evidence but investigation is stuck',
                    page.url(),
                    vlog,
                    scheduler,
                  );
                  opusUsed = true;
                  opusAdvisorInputTokens += opusResult.inputTokens;
                  opusAdvisorOutputTokens += opusResult.outputTokens;
                  opusAdvisorCalls++;
                  recordOpusUsage(opusResult.inputTokens, opusResult.outputTokens);
                  opusResponse = opusResult.response;

                  if (opusResponse.strategy && !opusResponse.verdict_recommendation) {
                    vlog.section('INVESTIGATOR (post-Opus auto-escalation)');
                    const guidanceMessage: Anthropic.Messages.MessageParam = {
                      role: 'user',
                      content: `\
EXPERT GUIDANCE: ${opusResponse.strategy}

Suggested steps:\n${opusResponse.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
                    };
                    const postEscalationMessages = [...retryResult.messages, guidanceMessage];

                    const postEscalationResult = await runInvestigatorLoop(
                      page,
                      context,
                      claim,
                      strategy,
                      evidence,
                      OPUS_BONUS_STEPS,
                      claimClockStartTime,
                      postEscalationMessages,
                      vlog,
                      scheduler,
                      claimTimeout,
                      monitors,
                      { allowOpusFallback: !softCapReached() && !hardCapReached() },
                    );
                    sonnetInputTokens += postEscalationResult.sonnetInputTokens;
                    sonnetOutputTokens += postEscalationResult.sonnetOutputTokens;
                    sonnetCalls += postEscalationResult.sonnetLlmCalls;
                    opusUnlockInputTokens += postEscalationResult.opusUnlockInputTokens;
                    opusUnlockOutputTokens += postEscalationResult.opusUnlockOutputTokens;
                    opusUnlockCalls += postEscalationResult.opusUnlockCalls;
                    opusFallbackInputTokens += postEscalationResult.opusFallbackInputTokens;
                    opusFallbackOutputTokens += postEscalationResult.opusFallbackOutputTokens;
                    opusFallbackCalls += postEscalationResult.opusFallbackCalls;
                    recordSonnetUsage(postEscalationResult.sonnetInputTokens, postEscalationResult.sonnetOutputTokens);
                    recordOpusUsage(
                      postEscalationResult.opusUnlockInputTokens + postEscalationResult.opusFallbackInputTokens,
                      postEscalationResult.opusUnlockOutputTokens + postEscalationResult.opusFallbackOutputTokens,
                    );
                    stats.httpRequestAttempts += postEscalationResult.stats.httpRequestAttempts;
                    stats.uiExecutionAttempts += postEscalationResult.stats.uiExecutionAttempts;
                    stats.realtimeObservationMs += postEscalationResult.stats.realtimeObservationMs;
                    stats.realtimeConnectionProbes += postEscalationResult.stats.realtimeConnectionProbes;
                    claimClockStartTime = postEscalationResult.claimClockStartTime;
                    claimTimedOut = claimTimedOut || postEscalationResult.timedOut;
                  }
                } catch (opusErr: any) {
                  const opusErrorMessage = opusErr?.message || String(opusErr);
                  vlog.log(
                    `[OPUS_AUTO_ESCALATION] advisor failed: ${opusErrorMessage} ` +
                      '— continuing with current evidence',
                  );
                }
              }

              const retryInteractivity = analyzeInteractivity(retryJudgeSnapshot.refs);
              const retryApiCallCount = monitors ? monitors.network.getApiCalls().length : -1;

              const retryJudgeResult = await callJudge(
                claim,
                evidence,
                retryJudgeScreenshot,
                retryJudgeSnapshot.full,
                true,
                opusResponse,
                vlog,
                scheduler,
                outputExpected,
                authBlocked,
                authType,
                retryInteractivity,
                retryApiCallCount,
              );
              sonnetInputTokens += retryJudgeResult.inputTokens;
              sonnetOutputTokens += retryJudgeResult.outputTokens;
              sonnetCalls++;
              recordSonnetUsage(retryJudgeResult.inputTokens, retryJudgeResult.outputTokens);

              finalVerdict = retryJudgeResult.verdict;
            }
          }
        }
      }
    }

    // ---- 10. Map verdict to ClaimVerdict ----
    // The verdict detail gets appended to evidence for richer output
    const evidenceSummary = finalVerdict.detail
      ? `${finalVerdict.evidence} (${finalVerdict.detail})`
      : finalVerdict.evidence;

    ingressProofState = evaluateIngressProof({
      claim,
      claimTypes,
      dataDependency,
      evidence,
      preflight,
      stats,
    });
    const allowNegativeProofReason = shouldAllowNegativeProofForDependency(dataDependency, ingressProofState);

    let terminalStatus = forcedStatus ?? (finalVerdict.status as ClaimStatus);
    let terminalEvidence = forcedEvidenceSummary || evidenceSummary;

    if (
      terminalStatus === 'larp' &&
      dataDependency.datasetDependency === 'required' &&
      !ingressProofState.producerPathBroken
    ) {
      terminalStatus = 'untestable';
      terminalEvidence =
        `${terminalEvidence} ` +
        'Dataset-dependent claim had empty/insufficient ingress evidence, ' +
        'but producer path was not deterministically proven broken.';
    }
    const defaultFallbackReason: ClaimReasonCode =
      terminalStatus === 'verified'
        ? 'REAL_OUTPUT_OBSERVED'
        : terminalStatus === 'larp'
          ? 'NEGATIVE_PROOF'
          : terminalStatus === 'untestable'
            ? preconditionsMissing.length > 0
              ? 'MISSING_PRECONDITION'
              : 'INSUFFICIENT_EVIDENCE'
            : terminalStatus === 'site_not_functioning'
              ? 'ACCESS_BLOCKED'
              : 'SYSTEM_ERROR';
    const fallbackReason = reasonCode === 'SYSTEM_ERROR' ? defaultFallbackReason : reasonCode;
    reasonCode = resolveReasonCodeWithPrecedence(
      terminalStatus,
      evidence,
      postPreconditions.reasonCode,
      fallbackReason,
      allowNegativeProofReason,
    );
    confidence = confidenceFromEvidence(terminalStatus, evidence);

    return finalizeClaim(terminalStatus, terminalEvidence, reasonCode, confidence, preconditionsMissing);
  } catch (err: any) {
    // Error during verification.
    vlog.log(`ERROR during claim verification: ${err.message}`);
    const hardUnreachable = isHardUnreachableSiteError(err);
    if (hardUnreachable) {
      const retryCheck = await confirmPersistentUnreachable(page, baseUrl, err, vlog);
      if (retryCheck.persisted) {
        reasonCode = 'ACCESS_BLOCKED';
        confidence = 0.85;
        return finalizeClaim(
          'site_not_functioning',
          `Website unreachable during claim execution and persisted after retry: ` +
            `${retryCheck.retryError || err.message}`,
          reasonCode,
          confidence,
          preconditionsMissing,
        );
      }

      reasonCode = 'ACCESS_BLOCKED';
      confidence = 0.65;
      return finalizeClaim(
        'site_not_functioning',
        `Website became unreachable during claim execution, but persistence was not confirmed after retry. ` +
          `Original error: ${err.message}`,
        reasonCode,
        confidence,
        preconditionsMissing,
      );
    }

    reasonCode = getFallbackReasonForError(err);
    confidence = 0.15;
    return finalizeClaim(
      'inconclusive',
      `Verification error: ${err.message}`,
      reasonCode,
      confidence,
      preconditionsMissing,
    );
  }
}

// ============================================
// setupClaimPage — Per-claim page setup helper
// ============================================
// Creates a new page from the shared context and configures it with:
// - Route interception (block fonts, media, off-domain images)
// - Dialog dismiss handler
// - Fresh ambient monitors (console + network)
//
// NOTE: Animation freeze CSS is NOT injected here because page.goto()
// in verifySingleClaim replaces the DOM, destroying any injected <style>.
// CSS injection happens inside verifySingleClaim AFTER navigation.
//
// Each claim gets its own page + monitors to prevent cross-claim contamination.
// The shared BrowserContext means cookies/localStorage are shared (important for
// future wallet-connect auth sharing).
async function setupClaimPage(
  context: BrowserContext,
  targetHost: string,
  vlog: VLog, // Accepts ClaimLogger (auto-prefixed) during parallel execution
): Promise<{ page: Page; monitors: PageMonitors }> {
  // Open a new tab in the shared context
  const page = await context.newPage();

  // Block fonts, media, and off-domain images (same rules as before).
  // page.route() persists across navigations — unlike addStyleTag(), route
  // handlers are registered at the page level and survive page.goto().
  await page.route('**/*', (route) => {
    const type = route.request().resourceType();
    if (type === 'font' || type === 'media') return route.abort();
    if (type === 'image') {
      try {
        const imgHost = new URL(route.request().url()).hostname;
        if (!imgHost.includes(targetHost) && !targetHost.includes(imgHost)) return route.abort();
      } catch {
        /* keep on parse failure */
      }
    }
    return route.continue();
  });

  // Dismiss JS dialogs (alert/confirm/prompt) automatically.
  // Event handlers persist across navigations (like routes).
  page.on('dialog', (dialog) => dialog.dismiss().catch(() => {}));

  // Attach fresh per-claim monitors — each claim gets independent signal collection.
  // No cross-claim contamination (e.g., claim 1's console errors don't affect claim 2's Judge).
  const consoleMonitor = new ConsoleMonitor();
  const networkMonitor = new NetworkMonitor();
  consoleMonitor.attach(page);
  networkMonitor.attach(page);
  const monitors: PageMonitors = { console: consoleMonitor, network: networkMonitor };

  vlog.log('Page setup complete (routes, monitors)');

  return { page, monitors };
}

// ============================================
// Main export: verifyClaims
// ============================================
// Orchestrates the full verification pipeline for all claims.
// Claims run in PARALLEL on separate browser tabs (pages) within
// a shared BrowserContext. A centralized LLM scheduler controls
// API call throughput to avoid rate limits.
//
// Flow:
//   1. Create shared BrowserContext (no page yet)
//   2. Open preflight page → run preflight → close preflight page
//   3. Create LLM scheduler for this run
//   4. Run all claims in parallel via runClaimPool:
//      - Each claim gets its own page via setupClaimPage()
//      - Each claim runs verifySingleClaim() independently
//      - All LLM calls go through the shared scheduler
//   5. Aggregate results, save learnings (sequentially — no race conditions)
export async function verifyClaims(
  claims: ExtractedClaim[],
  websiteUrl: string,
  learningsRepo: LearningRepository,
): Promise<VerificationResult> {
  const startTime = Date.now();
  const vlog = new VerifyLogger(websiteUrl);
  const runId = randomId();
  const metrics = getBrowserAgentMetrics();
  const costGovernor = new CostGovernor();

  vlog.log(`Run ID: ${runId}`);
  vlog.log(`Claims to verify (${claims.length}):`);
  claims.forEach((c, i) => vlog.log(`  [${i}] "${c.claim}" — pass: "${c.passCondition}"`));
  const initialClaimTypesByIndex = claims.map((claim) => classifyClaimTypes(claim));
  const finalClaimTypesByIndex = initialClaimTypesByIndex.map((types) => [...types]);
  initialClaimTypesByIndex.forEach((types, i) => vlog.log(`  [${i}] lanes: ${types.join(', ')}`));
  logStructured(vlog, { runId, stage: 'run_start', websiteUrl, claimCount: claims.length });

  // Aggregate results — pre-allocate to maintain original claim order
  const results: ClaimVerdict[] = new Array(claims.length);
  const reasonCodesByIndex: ClaimReasonCode[] = new Array(claims.length).fill('SYSTEM_ERROR');
  const evidenceByIndex: EvidenceArtifact[][] = claims.map(() => []);
  const durationMsByIndex: number[] = new Array(claims.length).fill(0);
  // Pool results for post-pool processing (learning saves, cost aggregation)
  let poolResults: PoolResult<SingleClaimResult>[] = [];
  let totalSteps = 0;
  // Sonnet totals
  let totalSonnetInputTokens = 0;
  let totalSonnetOutputTokens = 0;
  let totalSonnetCalls = 0;
  // Opus Input Unlock totals (callOpusInputUnlock mini-loop)
  let totalOpusUnlockInputTokens = 0;
  let totalOpusUnlockOutputTokens = 0;
  let totalOpusUnlockCalls = 0;
  // Opus Fallback totals (Sonnet timeout → Opus retry)
  let totalOpusFallbackInputTokens = 0;
  let totalOpusFallbackOutputTokens = 0;
  let totalOpusFallbackCalls = 0;
  // Opus Advisor totals (callOpusAdvisor escalation)
  let totalOpusAdvisorInputTokens = 0;
  let totalOpusAdvisorOutputTokens = 0;
  let totalOpusAdvisorCalls = 0;

  // Load learnings from DB (read-only during parallel execution — saves happen after)
  const learnings = await learningsRepo.findAll();
  vlog.log(`Loaded ${learnings.length} learnings from past runs`);

  // Browser management — context-level (pages created per-claim)
  let browserContext: BrowserContext | null = null;
  let scheduler: LLMScheduler | null = null;

  try {
    // Validate URL
    const parsed = new URL(ensureHttps(websiteUrl));
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      metrics.recordRun('failed');
      return {
        verdicts: claims.map((c) =>
          mapClaimForFlags({
            claim: c.claim,
            status: 'inconclusive' as ClaimStatus,
            evidence: 'Invalid URL scheme',
            reasonCode: 'SYSTEM_ERROR',
            confidence: 0.1,
          }),
        ),
        metadata: { stepsUsed: 0, totalTimeMs: Date.now() - startTime, runId },
        error: 'Invalid URL scheme — only http/https allowed',
      };
    }

    // ---- Launch browser context (no page yet) ----
    // Pages are created per-claim via context.newPage(). The shared context
    // means cookies/localStorage are shared — important for future wallet login.
    console.log(`[Verify-v3] Starting verification for ${websiteUrl} with ${claims.length} claims`);
    const tBrowser = Date.now();
    browserContext = await getContext();
    vlog.log(`Browser context ready (${Date.now() - tBrowser}ms)`);

    const targetHost = parsed.hostname;

    // ---- Hoisted preflight: run once on a temporary page ----
    // Open a dedicated page for preflight, run it, then close the page.
    // The preflight result (read-only) is shared across all parallel claims.
    vlog.section('PREFLIGHT (hoisted)');
    vlog.humanSection('RUN START');
    vlog.human(`Website: ${parsed.href}`);
    vlog.human(`Claims: ${claims.length}`);
    vlog.human('Preflight started.');
    const preflightPage = await browserContext.newPage();

    // Set up route blocking on the preflight page
    await preflightPage.route('**/*', (route) => {
      const type = route.request().resourceType();
      if (type === 'font' || type === 'media') return route.abort();
      if (type === 'image') {
        try {
          const imgHost = new URL(route.request().url()).hostname;
          if (!imgHost.includes(targetHost) && !targetHost.includes(imgHost)) return route.abort();
        } catch {
          /* keep on parse failure */
        }
      }
      return route.continue();
    });
    preflightPage.on('dialog', (dialog) => dialog.dismiss().catch(() => {}));

    vlog.log(`Navigating to base URL: ${parsed.href}`);
    await preflightPage.goto(parsed.href, { waitUntil: 'domcontentloaded', timeout: PAGE_LOAD_TIMEOUT });

    // Inject animation freeze CSS for stable preflight screenshots
    await preflightPage.addStyleTag({
      content: `\
*, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }`,
    });
    await preflightPage.waitForTimeout(300);

    const cachedPreflight = await runPreflight(preflightPage, parsed.href, vlog);
    vlog.human(
      `Preflight summary: cloudflare=${cachedPreflight.cloudflare}, ` +
        `links=${cachedPreflight.navLinks.length}, endpoints=${cachedPreflight.knownEndpoints.length}`,
    );

    // Close the preflight page — no longer needed. Claim pages navigate independently.
    await preflightPage.close();
    vlog.log('Preflight page closed — claim pages will navigate independently');

    // If Cloudflare blocks access, mark all claims as inconclusive immediately
    if (cachedPreflight.cloudflare) {
      vlog.log('Cloudflare detected — all claims inconclusive');
      metrics.recordRun('failed');
      return {
        verdicts: claims.map((c) =>
          mapClaimForFlags({
            claim: c.claim,
            status: 'untestable',
            evidence: 'Website behind Cloudflare protection — could not access',
            reasonCode: 'ACCESS_BLOCKED',
            confidence: 0.9,
            preconditionsMissing: ['Access blocked by challenge layer (Cloudflare/CAPTCHA)'],
          }),
        ),
        metadata: { stepsUsed: 0, totalTimeMs: Date.now() - startTime, runId },
      };
    }

    // ---- Optional domain adapter selection (generic-first hybrid mode) ----
    const selectedAdapter = pickAdapter(parsed.href, cachedPreflight);
    if (selectedAdapter) {
      vlog.log(`[ADAPTER] selected "${selectedAdapter.id}" (confidence=${selectedAdapter.confidence.toFixed(2)})`);
    } else {
      vlog.log('[ADAPTER] no domain adapter selected — using generic lane plans only');
    }

    // ---- Create LLM scheduler for this run ----
    // All claim pipelines share this scheduler. It controls how many API calls
    // are in-flight simultaneously and enforces spacing to avoid rate limits.
    scheduler = createScheduler();

    // ---- Run claims in parallel via pool ----
    // Each claim gets its own browser page, monitors, and isolated state.
    // Launch all claims immediately and let the shared LLM scheduler enforce
    // API throughput (max_inflight + spacing). This avoids late-start claims.
    const claimConcurrency = Math.max(1, Math.min(claims.length, MAX_CLAIM_CONCURRENCY));
    // The pool controls concurrency with
    // staggered launches to avoid simultaneous page loads.
    vlog.section('PARALLEL CLAIM EXECUTION');
    vlog.humanSection('PARALLEL CLAIM EXECUTION');
    vlog.human(`Claim concurrency: ${claimConcurrency}`);
    vlog.human(`Claim stagger: ${CLAIM_STAGGER_MS}ms`);
    if (claimConcurrency < claims.length) {
      vlog.log(`[PARALLEL_CLAIM_CAP] capping claim concurrency to ${claimConcurrency} for ${claims.length} claims`);
    }
    vlog.log(`\
Launching ${claims.length} claims in parallel (concurrency=${claimConcurrency}, stagger=${CLAIM_STAGGER_MS}ms)`);

    poolResults = await runClaimPool(
      claims.map((claim, i) => async () => {
        // Create a per-claim logger that auto-prefixes all log/section calls
        // with [C1], [C2], etc. This makes interleaved parallel logs readable.
        const cvlog = new ClaimLogger(vlog, i);
        cvlog.section(`CLAIM ${i + 1}/${claims.length}: "${claim.claim}"`);

        // Create a fresh page + monitors for this claim
        const { page: claimPage, monitors: claimMonitors } = await setupClaimPage(browserContext!, targetHost, cvlog);

        try {
          const claimTypes = initialClaimTypesByIndex[i];
          const adapterHints = selectedAdapter ? selectedAdapter.claimHints(claim) : [];
          const adapterProbeUrls =
            selectedAdapter && adapterHints.length > 0
              ? selectedAdapter
                  .deterministicProbes(parsed.href, claim)
                  .filter((p) => p.kind === 'http')
                  .map((p) => p.url)
              : [];

          // Each claim navigates to the base URL independently on its own page.
          // No same-site reuse optimization (each page starts fresh) — acceptable
          // tradeoff since parallelism saves 100s+ vs the ~3s navigation cost.
          // The ClaimLogger flows through to all downstream functions (investigator,
          // judge, agents) so every log line gets the [CN] prefix automatically.
          const claimResult = await verifySingleClaim(
            claimPage,
            browserContext!,
            claim,
            parsed.href,
            learnings,
            cvlog,
            scheduler!,
            cachedPreflight,
            CLAIM_TIMEOUT, // Each claim gets the full timeout since they run in parallel
            claimMonitors,
            {
              claimTypes,
              runId,
              costGovernor,
              adapterHints,
              adapterProbeUrls,
            },
          );

          cvlog.log(
            `Result: ${claimResult.result.status} — ${claimResult.result.evidence?.slice(0, 150) ?? '(no evidence)'}`,
          );
          return claimResult;
        } finally {
          // Clean up the claim's page (tab) regardless of success or failure.
          // The context stays open — other claim pages may still be running.
          try {
            await claimPage.close();
          } catch {
            /* ignore — page may already be closed */
          }
        }
      }),
      { concurrency: claimConcurrency, staggerMs: CLAIM_STAGGER_MS },
    );

    // ---- Process pool results ----
    // Results are in original claim order (pool preserves indexing).
    // Failed claims get marked as inconclusive. Learning saves happen
    // sequentially here to avoid file write race conditions.
    for (let i = 0; i < poolResults.length; i++) {
      const poolResult = poolResults[i];

      if (!poolResult.ok) {
        // Claim pipeline threw an error.
        const errMsg = poolResult.error instanceof Error ? poolResult.error.message : String(poolResult.error);
        const hardUnreachable = isHardUnreachableSiteError(errMsg);
        const reason = hardUnreachable ? 'ACCESS_BLOCKED' : getFallbackReasonForError(errMsg);
        vlog.claimLog(i, `POOL ERROR: ${errMsg}`);
        results[i] = {
          claim: claims[i].claim,
          status: (hardUnreachable ? 'site_not_functioning' : 'inconclusive') as ClaimStatus,
          evidence: hardUnreachable
            ? `Website unreachable during claim execution (pool boundary; no persistent retry confirmation): ${errMsg}`
            : `Verification error: ${errMsg}`,
          reasonCode: reason,
          confidence: hardUnreachable ? 0.65 : 0.15,
        };
        reasonCodesByIndex[i] = reason;
        evidenceByIndex[i] = [];
        continue;
      }

      const claimResult = poolResult.value;
      results[i] = { ...claimResult.result };
      finalClaimTypesByIndex[i] = [...claimResult.claimTypes];
      reasonCodesByIndex[i] = claimResult.reasonCode;
      evidenceByIndex[i] = [...claimResult.evidence];
      durationMsByIndex[i] = claimResult.durationMs;

      // Accumulate costs — each Opus category tracked separately
      totalSonnetInputTokens += claimResult.sonnetInputTokens;
      totalSonnetOutputTokens += claimResult.sonnetOutputTokens;
      totalSonnetCalls += claimResult.sonnetCalls;
      totalOpusUnlockInputTokens += claimResult.opusUnlockInputTokens;
      totalOpusUnlockOutputTokens += claimResult.opusUnlockOutputTokens;
      totalOpusUnlockCalls += claimResult.opusUnlockCalls;
      totalOpusFallbackInputTokens += claimResult.opusFallbackInputTokens;
      totalOpusFallbackOutputTokens += claimResult.opusFallbackOutputTokens;
      totalOpusFallbackCalls += claimResult.opusFallbackCalls;
      totalOpusAdvisorInputTokens += claimResult.opusAdvisorInputTokens;
      totalOpusAdvisorOutputTokens += claimResult.opusAdvisorOutputTokens;
      totalOpusAdvisorCalls += claimResult.opusAdvisorCalls;
      const claimLlmCallsForSteps =
        claimResult.sonnetCalls +
        claimResult.opusUnlockCalls +
        claimResult.opusFallbackCalls +
        claimResult.opusAdvisorCalls;
      totalSteps += claimLlmCallsForSteps;

      // Update learning scores for used learnings (async DB writes)
      const success = claimResult.result.status === 'verified';
      for (const learningId of claimResult.usedLearningIds) {
        await learningsRepo.updateScore(learningId, success);
      }

      // Save new learning if Opus helped — deferred to here (post-pool)
      // to avoid concurrent file writes that could corrupt learnings.json.
      // Same logic as before, just executed sequentially after all claims finish.
      if (
        claimResult.opusUsed &&
        claimResult.opusResponse?.learnable &&
        (claimResult.result.status === 'verified' || claimResult.result.status === 'larp')
      ) {
        const proofSketch = claimResult.evidence
          .filter((e) => e.strength === 'strong')
          .map((e) => `${e.type}: ${e.payload.slice(0, 150)}`)
          .join('; ');

        const keywords = claims[i].claim
          .toLowerCase()
          .split(/\s+/)
          .filter((w) => w.length > 3 && !['the', 'and', 'for', 'with', 'that', 'this', 'from'].includes(w));

        // Build the learning object — id and created are auto-generated by PostgreSQL.
        const newLearning: Learning = {
          id: '', // Auto-generated UUID by DB
          created: new Date().toISOString(),
          score: 1.0,
          site_pattern: claimResult.opusResponse.learning_summary || 'General verification pattern',
          obstacle: claimResult.opusResponse.reasoning,
          solution: claimResult.opusResponse.strategy,
          proof_sketch: proofSketch,
          claim_keywords: keywords.slice(0, 10),
          times_used: 0,
          times_succeeded: 0,
        };

        await learningsRepo.save(newLearning);
        vlog.log(`Saved new learning: "${newLearning.site_pattern}"`);
      }
    }
  } catch (err: any) {
    // Top-level error (browser launch, preflight failure, etc.)
    console.error('[Verify-v3] Verification error:', err.message);
    vlog.log(`FATAL ERROR: ${err.message}`);
    metrics.recordRun('failed');

    // Mark any unresolved claims.
    const hardUnreachable = isHardUnreachableSiteError(err);
    for (let i = 0; i < claims.length; i++) {
      if (!results[i]) {
        const reason = hardUnreachable ? 'ACCESS_BLOCKED' : getFallbackReasonForError(err);
        results[i] = {
          claim: claims[i].claim,
          status: (hardUnreachable ? 'site_not_functioning' : 'inconclusive') as ClaimStatus,
          evidence: hardUnreachable
            ? `Website unreachable during base navigation (transient failure not confirmed): ${err.message}`
            : `Verification interrupted: ${err.message}`,
          reasonCode: reason,
          confidence: hardUnreachable ? 0.65 : 0.1,
        };
        reasonCodesByIndex[i] = reason;
        evidenceByIndex[i] = [];
      }
    }
  } finally {
    // Clean up the entire browser context (closes all remaining pages)
    if (browserContext) {
      await closePage(browserContext);
    }
  }

  // Fill any unexpected holes defensively before final post-processing.
  for (let i = 0; i < claims.length; i++) {
    if (!results[i]) {
      results[i] = {
        claim: claims[i].claim,
        status: 'inconclusive' as ClaimStatus,
        evidence: 'Verification interrupted before claim result was produced',
        reasonCode: 'SYSTEM_ERROR',
        confidence: 0.1,
      };
      reasonCodesByIndex[i] = 'SYSTEM_ERROR';
      evidenceByIndex[i] = [];
    }
  }

  // Cross-claim dependency-aware upgrades (conservative):
  // only upgrade untestable -> larp when local negatives + shared blocker set agree.
  const dependencyContexts: ClaimDependencyContext[] = claims.map((claim, i) => ({
    index: i,
    claim,
    claimTypes: finalClaimTypesByIndex[i],
    result: results[i],
    reasonCode: reasonCodesByIndex[i],
    evidence: evidenceByIndex[i],
  }));
  const adjustedDependencyContexts = applyDependencyAwareVerdicts(dependencyContexts, vlog);
  for (const ctx of adjustedDependencyContexts) {
    results[ctx.index] = ctx.result;
    reasonCodesByIndex[ctx.index] = ctx.reasonCode;
  }

  // Record final per-claim metrics after dependency-aware adjustment.
  for (let i = 0; i < claims.length; i++) {
    if (durationMsByIndex[i] > 0) {
      metrics.observeClaimLatency(durationMsByIndex[i]);
    }
    finalClaimTypesByIndex[i].forEach((claimType) =>
      metrics.recordClaim(results[i].status, reasonCodesByIndex[i], claimType),
    );
    vlog.log(`Claim ${i + 1} result: ${results[i].status} — ${results[i].evidence}`);
  }

  // ---- Compute costs ----
  // Sonnet cost
  const sonnetCost =
    (totalSonnetInputTokens / 1_000_000) * SONNET_INPUT_COST +
    (totalSonnetOutputTokens / 1_000_000) * SONNET_OUTPUT_COST;
  // Opus costs — all 3 categories use the same per-token pricing
  const opusUnlockCost =
    (totalOpusUnlockInputTokens / 1_000_000) * OPUS_INPUT_COST +
    (totalOpusUnlockOutputTokens / 1_000_000) * OPUS_OUTPUT_COST;
  const opusFallbackCost =
    (totalOpusFallbackInputTokens / 1_000_000) * OPUS_INPUT_COST +
    (totalOpusFallbackOutputTokens / 1_000_000) * OPUS_OUTPUT_COST;
  const opusAdvisorCost =
    (totalOpusAdvisorInputTokens / 1_000_000) * OPUS_INPUT_COST +
    (totalOpusAdvisorOutputTokens / 1_000_000) * OPUS_OUTPUT_COST;
  const totalOpusCost = opusUnlockCost + opusFallbackCost + opusAdvisorCost;
  const totalOpusCalls = totalOpusUnlockCalls + totalOpusFallbackCalls + totalOpusAdvisorCalls;
  const totalCost = sonnetCost + totalOpusCost;
  const totalMs = Date.now() - startTime;

  // ---- Final log ----
  vlog.section('FINAL RESULTS');
  vlog.humanSection('RUN RESULT');
  results.forEach((r) => vlog.log(`  ${r.status}: "${r.claim}" — ${r.evidence?.slice(0, 200) ?? '(no evidence)'}`));
  results.forEach((r) => vlog.human(`${r.status}: "${r.claim}" — ${r.evidence ?? '(no evidence)'}`));
  vlog.log('');
  vlog.log(`Total: ${totalSteps} steps, ${totalMs}ms, ${results.length} claims (parallel)`);
  vlog.log(`\
Sonnet: ${totalSonnetCalls} calls, ${totalSonnetInputTokens} in + ${totalSonnetOutputTokens} out tokens, \
$${sonnetCost.toFixed(4)}`);
  // Only log Opus categories that were actually used (skip 0-call lines)
  if (totalOpusUnlockCalls > 0) {
    vlog.log(`\
Opus Input Unlock: ${totalOpusUnlockCalls} calls, ${totalOpusUnlockInputTokens} in + ${totalOpusUnlockOutputTokens} \
out tokens, $${opusUnlockCost.toFixed(4)}`);
  }
  if (totalOpusFallbackCalls > 0) {
    vlog.log(`\
Opus Fallback: ${totalOpusFallbackCalls} calls, ${totalOpusFallbackInputTokens} in + ${totalOpusFallbackOutputTokens} \
out tokens, $${opusFallbackCost.toFixed(4)}`);
  }
  if (totalOpusAdvisorCalls > 0) {
    vlog.log(`\
Opus Advisor: ${totalOpusAdvisorCalls} calls, ${totalOpusAdvisorInputTokens} in + ${totalOpusAdvisorOutputTokens} out \
tokens, $${opusAdvisorCost.toFixed(4)}`);
  }
  vlog.log(`Opus total: ${totalOpusCalls} calls, $${totalOpusCost.toFixed(4)}`);
  vlog.log(`Total cost: $${totalCost.toFixed(4)}`);
  vlog.human(`Total steps: ${totalSteps}`);
  vlog.human(`Total runtime: ${totalMs}ms`);
  vlog.human(`Sonnet calls: ${totalSonnetCalls}, Opus calls: ${totalOpusCalls}`);
  vlog.human(`Total cost: $${totalCost.toFixed(4)}`);
  if (scheduler) {
    const timing = scheduler.getTimingSummary();
    vlog.log(`LLM timing: ${timing.calls} calls, avg queue=${timing.avgQueueMs}ms, avg api=${timing.avgApiMs}ms`);
    vlog.human(`LLM timing: calls=${timing.calls}, avgQueue=${timing.avgQueueMs}ms, avgApi=${timing.avgApiMs}ms`);
  }
  metrics.observeCost(totalCost);
  const runStatus = results.some((r) => r.status === 'inconclusive') ? 'partial_error' : 'completed';
  metrics.recordRun(runStatus);
  logStructured(vlog, {
    runId,
    stage: 'run_end',
    runStatus,
    totalSteps,
    totalMs,
    totalCost,
    claimCount: results.length,
  });
  vlog.flush();

  console.log(
    `[Verify-v3] Done: ${totalSteps} steps, ${totalMs}ms, ${results.length} claims (parallel), ` +
      `Sonnet: ${totalSonnetCalls} calls $${sonnetCost.toFixed(4)}, ` +
      `Opus: ${totalOpusCalls} calls $${totalOpusCost.toFixed(4)} ` +
      `(unlock=${totalOpusUnlockCalls} fallback=${totalOpusFallbackCalls} advisor=${totalOpusAdvisorCalls}), ` +
      `Total: $${totalCost.toFixed(4)}`,
  );

  return {
    verdicts: results.map((result) => mapClaimForFlags(result)),
    metadata: {
      stepsUsed: totalSteps,
      totalTimeMs: totalMs,
      apiCost: totalCost,
      llmCalls: totalSonnetCalls + totalOpusCalls,
      runId,
    },
  };
}
