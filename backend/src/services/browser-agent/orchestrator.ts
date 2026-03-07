// ============================================
// orchestrator.ts — verifySingleClaim + main verifyClaims export
// ============================================
// Orchestrates the full verification pipeline for all claims.
// Each claim gets its own isolated investigation with the full
// Preflight → Strategist → Investigator → Judge pipeline.

import Anthropic from '@anthropic-ai/sdk';
// Base58 decoder: converts raw key bytes to a base58 string for the recovery file.
// getBase58Decoder().decode(bytes) -> base58 string (opposite of getBase58Encoder().encode).
import { getBase58Decoder } from '@solana/kit';
import { BrowserContext, Page } from 'playwright';

import { MetricsRecorder } from '../../infrastructure/metrics/metrics';
import { LearningService } from '../../learning';
import { ProgressFn } from '../../types/common';
import { getLangfuse } from '../../utils/langfuse';
import { randomId } from '../../utils/random';
// withTiming — centralized async timing wrapper (Phase 10 instrumentation).
// Wraps each pipeline stage to log duration to console and optionally vlog.
// Used for: browser_context, preflight, wallet_funding, investigation, token_sellback, reclaim.
import { withTiming } from '../../utils/timing';
import { closePage, getContext } from '../browser/browser.runtime';
import { pickAdapterForClaim } from './adapters';
import { callJudge, callOpusAdvisor, callStrategist, isOutputExpected } from './agents';
import { classifyClaimTypes, detectPlatformName } from './claimClassifier';
import {
  BASE_STEPS,
  CLAIM_STAGGER_MS,
  CLAIM_TIMEOUT,
  JUDGE_RETRY_STEPS,
  MAX_CLAIM_CONCURRENCY,
  OPUS_BONUS_STEPS,
  OPUS_FALLBACK_MIN_REMAINING_MS,
  OPUS_INPUT_COST,
  OPUS_OUTPUT_COST,
  PAGE_LOAD_TIMEOUT,
  SKIP_STRATEGIST,
  SONNET_INPUT_COST,
  SONNET_OUTPUT_COST,
  VERIFY_ENABLE_UNTESTABLE,
  VERIFY_EXPOSE_EXTENDED_FIELDS,
  WALLET_ENABLED,
} from './config';
import { CostGovernor } from './costGovernor';
import { ClaimDataDependency, classifyClaimDataDependency } from './dataDependency';
import { applyDependencyAwareVerdicts, ClaimDependencyContext } from './dependencyVerdict';
import { evaluateEvidenceGate, hasMediumOrStrongEvidenceDelta } from './evidenceGate';
import { evaluateIngressProof, IngressProofState, summarizeIngressProof } from './ingressProof';
import { runInvestigatorLoop } from './investigator';
import { findRelevantLearnings } from './learnings';
// LLM scheduler — all API calls go through this for rate limiting
import { createScheduler, LLMScheduler } from './llmScheduler';
import { ClaimLogger, VerifyLogger, VLog } from './logger';
// Pool for running claim pipelines concurrently
import { PoolResult, runClaimPool } from './pool';
import { evaluatePreconditions } from './preconditionEngine';
import { runPreflight } from './preflight';
import { hasExpectedEvidenceDelta, isExecutableJudgeFeedback } from './retryPolicy';
import { SharedDiscovery } from './sharedDiscovery';
import { WalletToolContext } from './tools/executeTool';
import { VerifyTracer } from './tracer';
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
import { detectConsentGate, resolveConsentGatePreflight } from './utils/consentGate';
import { extractDOM } from './utils/domSummary';
import { ConsoleMonitor, isCrashError, NetworkMonitor, PageMonitors } from './utils/pageMonitors';
import { ensureHttps } from './utils/safeUrl';
import { takeScreenshot } from './utils/screenshot';
// Wallet lifecycle functions — ephemeral wallet generation, funding, reclaim, and cleanup.
// These are used to give each scan an isolated funded wallet for wallet-gated claims.
import {
  type BalanceSnapshot, // Balance snapshot type for drain detection baseline
  collectSiwsPhishingEvidence, // Collect SIWS phishing signals from browser (Phase 8)
  discardKeypair,
  type DrainReport, // Drain report type for verified result
  fundSessionWallet,
  generateSessionWallet,
  getFunderSigner,
  injectWalletProvider, // Inject Phantom mock into browser context after funding
  persistSession,
  removeSession,
  takeBalanceSnapshot, // Take initial balance snapshot after funding (Phase 8 drain detection)
  type WalletSession,
} from './wallet';

interface VerifySingleClaimOptions {
  claimTypes: ClaimType[];
  runId: string;
  costGovernor: CostGovernor;
  adapterHints: string[];
  adapterDirective?: string | null; // Hard investigator directive from adapter (injected into system prompt)
  adapterRequiredProof?: string[] | null; // Proof artifacts the Judge must see before returning "verified"
  tracer?: VerifyTracer | null; // Langfuse tracer — null when tracing is disabled
  claimIndex?: number; // 0-based claim index for Langfuse span naming
  sharedDiscovery?: SharedDiscovery | null; // Cross-claim discovery bus for sharing budget blocks between siblings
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
  if (status === 'broken') return clampConfidence(0.5 + medium * 0.06 + negativeStrong * 0.1);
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

// Check whether ANY medium-or-stronger negative evidence exists.
// Used by SUCCESS_LOCK to decide if the Judge should weigh competing evidence
// instead of immediately finalizing as verified. Even a single medium negative
// (e.g., "PURGED status", "buy button disabled") means the positive signals
// might be misleading and the Judge should arbitrate.
function hasMediumOrStrongNegativeEvidence(evidence: EvidenceArtifact[]): boolean {
  return evidence.some(
    (e) => (e.type === 'negative' || e.stage === 'negative') && (e.strength === 'medium' || e.strength === 'strong'),
  );
}

function shouldAllowNegativeProofForDependency(
  dataDependency: ClaimDataDependency,
  ingressProof: IngressProofState | null,
): boolean {
  if (dataDependency.datasetDependency !== 'required') return true;
  return ingressProof?.producerPathBroken === true;
}

/**
 * Rewrites common tool-output patterns in evidence payloads into
 * user-friendly sentences. LLM-generated text that doesn't match
 * any known pattern passes through unchanged.
 */
function humanizePayload(payload: string): string {
  // "http_request returned 404 for https://example.com/api/foo"
  const httpMatch = payload.match(/^http_request returned (\d{3}) for (.+)$/i);
  if (httpMatch) {
    const [, code, url] = httpMatch;
    const path = extractPath(url);
    if (/^4\d\d$/.test(code)) return `The API at ${path} doesn't exist (${code}).`;
    if (/^5\d\d$/.test(code)) return `The API at ${path} returned a server error (${code}).`;
    return `The API at ${path} returned HTTP ${code}.`;
  }

  // "open_tab returned 404 for https://example.com/docs (optional suffix)"
  const tabMatch = payload.match(/^open_tab returned (\d{3}) for ([^\s(]+)/i);
  if (tabMatch) {
    const [, code, url] = tabMatch;
    const path = extractPath(url);
    return `The page at ${path} doesn't exist (${code}).`;
  }

  // "all deterministic api candidates returned 404"
  if (/all deterministic api candidates returned 404/i.test(payload)) {
    return 'None of the expected API endpoints were found.';
  }

  // "UI fallback could not find a safe input+action pair."
  if (/no safe input\+action pair/i.test(payload)) {
    return 'No interactive elements for this feature were found on the page.';
  }

  return payload;
}

/** Extracts the pathname from a URL, falling back to the raw string. */
function extractPath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

function summarizeNegativeEvidence(evidence: EvidenceArtifact[]): string {
  const negativeArtifacts = evidence
    .filter((e) => e.type === 'negative' || e.stage === 'negative')
    .sort((a, b) => (a.strength === 'strong' ? -1 : 0) - (b.strength === 'strong' ? -1 : 0))
    .slice(0, 3);
  if (negativeArtifacts.length === 0) {
    return 'No specific evidence of this feature was found during testing.';
  }
  return negativeArtifacts.map((e) => humanizePayload(e.payload)).join(' ');
}

function summarizeStrongPositiveEvidence(evidence: EvidenceArtifact[]): string {
  const positiveArtifacts = evidence
    .filter((e) => e.strength === 'strong' && (e.stage === 'execution_succeeded' || e.stage === 'real_output_observed'))
    .slice(0, 3);
  if (positiveArtifacts.length === 0) {
    return 'Strong execution evidence observed during investigation.';
  }
  return positiveArtifacts.map((e) => humanizePayload(e.payload)).join(' ');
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
const PROVIDER_OVERLOAD_USER_MESSAGE =
  'Verification is temporarily unavailable because our service provider is experiencing high demand. ' +
  'Please try again in a few minutes.';

/** User-facing message when the Anthropic API key has run out of credits. */
const INSUFFICIENT_CREDITS_USER_MESSAGE =
  'Qualty is temporarily unable to run verifications. Our team has been notified and is working on it. ' +
  'Please try again later.';

function isProviderOverloadMessage(message: string): boolean {
  return /(\b529\b|overloaded[_\s-]?error|temporarily\s+overloaded|service\s+overloaded)/i.test(message);
}

/** Detects Anthropic "credit balance is too low" errors (billing/quota exhaustion). */
function isInsufficientCreditsMessage(message: string): boolean {
  return /credit\s+balance\s+is\s+too\s+low/i.test(message);
}

function getFallbackReasonForError(err: unknown): ClaimReasonCode {
  const message = err instanceof Error ? err.message : String(err);
  if (isInsufficientCreditsMessage(message)) return 'RATE_LIMITED';
  if (/rate|429/i.test(message) || isProviderOverloadMessage(message)) return 'RATE_LIMITED';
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

// Detect Playwright navigation timeouts (e.g., "Timeout 15000ms exceeded").
// Kept separate from isHardUnreachableSiteError because timeouts should only
// be treated as "unreachable" during initial navigation — not mid-investigation.
// See Fix #17 docs for why this is NOT added to the shared helper.
function isTimeoutError(err: unknown): boolean {
  const message = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return /timeout.*exceeded/i.test(message);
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
  treatTimeoutAsHard = false,
): Promise<UnreachableRetryCheck> {
  // Check if the initial error qualifies as "hard unreachable".
  // When treatTimeoutAsHard is true, navigation timeouts also qualify
  // (used by the initial page.goto caller — Fix #17).
  const isHard = isHardUnreachableSiteError(initialError) || (treatTimeoutAsHard && isTimeoutError(initialError));
  if (!isHard) return { persisted: false };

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
    // On retry, also consider timeouts as "persistent" when the caller opted in.
    // This ensures a site that times out twice is classified as unreachable.
    const persisted = isHardUnreachableSiteError(retryError) || (treatTimeoutAsHard && isTimeoutError(retryError));
    vlog.log(
      `[UNREACHABLE_RETRY] retry failed: ${retryMessage} ` +
        `(persistent-hard-unreachable=${persisted ? 'yes' : 'no'})`,
    );
    return { persisted, retryError: retryMessage };
  }
}

// ============================================
// Stuck-loading detection — catches SPAs that never finish rendering
// ============================================
// DOMContentLoaded fires for most SPAs (the HTML shell loads), but the JS app
// may never hydrate — the page shows a loading spinner/bar indefinitely.
// This pattern is invisible to isHardUnreachableSiteError (no network error)
// and bypasses the stale UI check (tech signals ARE present).
//
// Detection heuristic (all three conditions must be true):
//   1. SPA framework detected (React, Vue, Vite, etc.)
//   2. Barely any interactive elements rendered (<=2 refs)
//   3. Loading indicator text visible in the aria snapshot
//
// To avoid false positives on slow SPAs, we wait STUCK_LOADING_RECHECK_MS
// and re-check. If the page is STILL in the same state, it's stuck.

/** Text patterns that indicate a page is showing a loading indicator. */
const LOADING_INDICATOR_PATTERN = /\b(loading|spinner|skeleton|please wait|initializing|connecting)\b/i;

/** How long to wait before re-checking a suspected stuck page (ms). */
const STUCK_LOADING_RECHECK_MS = 4000;

/**
 * Maximum interactive element count that still qualifies as "not rendered."
 * A stuck page might have a logo link or a single nav button alongside the spinner.
 * Fully rendered SPAs typically have 10+ interactive elements.
 */
const STUCK_LOADING_MAX_INTERACTIVE = 2;

interface StuckLoadingCheck {
  stuck: boolean;
}

/**
 * Determines whether a page looks like a stuck-loading SPA based on
 * preflight tech signals, interactivity counts, and snapshot text.
 * Pure heuristic — no page interaction, just data inspection.
 *
 * @returns true when the page matches the stuck-loading pattern.
 */
export function isStuckLoadingCandidate(
  techSignals: string[],
  totalInteractive: number,
  snapshotText: string,
): boolean {
  return (
    techSignals.length > 0 &&
    totalInteractive <= STUCK_LOADING_MAX_INTERACTIVE &&
    LOADING_INDICATOR_PATTERN.test(snapshotText)
  );
}

/**
 * Async wrapper that runs the heuristic, waits, re-snapshots, and confirms.
 * Called once per claim between consent-gate resolution and the stale UI check.
 */
async function detectStuckLoading(
  preflight: PreflightReport,
  interactivity: ReturnType<typeof analyzeInteractivity>,
  snapshot: { full: string },
  page: Page,
  vlog: VLog,
): Promise<StuckLoadingCheck> {
  // First pass — quick check on existing data (no extra cost)
  if (!isStuckLoadingCandidate(preflight.techSignals, interactivity.totalInteractive, snapshot.full)) {
    return { stuck: false };
  }

  vlog.log(
    `[STUCK_LOADING] candidate detected — tech=${preflight.techSignals.join(',')} ` +
      `interactive=${interactivity.totalInteractive} — rechecking in ${STUCK_LOADING_RECHECK_MS}ms`,
  );

  // Wait and re-snapshot to avoid false-positiving on slow-but-functional SPAs
  await page.waitForTimeout(STUCK_LOADING_RECHECK_MS);
  const recheckSnapshot = await extractDOM(page);
  const recheckInteractivity = analyzeInteractivity(recheckSnapshot.refs);

  if (isStuckLoadingCandidate(preflight.techSignals, recheckInteractivity.totalInteractive, recheckSnapshot.full)) {
    vlog.log(
      `[STUCK_LOADING] confirmed — still stuck after recheck ` +
        `(interactive=${recheckInteractivity.totalInteractive})`,
    );
    return { stuck: true };
  }

  vlog.log(
    `[STUCK_LOADING] resolved after recheck — interactive=${recheckInteractivity.totalInteractive} ` +
      `(was ${interactivity.totalInteractive})`,
  );
  return { stuck: false };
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
  walletContext?: WalletToolContext, // Wallet session + scanned token address (threaded to executeTool)
): Promise<SingleClaimResult> {
  const startedAt = Date.now();
  const claimTypes = options?.claimTypes ?? ['ui'];
  const dataDependency = classifyClaimDataDependency(claim, claimTypes);
  let ingressProofState: IngressProofState | null = null;
  const runId = options?.runId ?? 'unknown-run';
  const costGovernor = options?.costGovernor;
  const adapterHints = options?.adapterHints ?? [];
  const adapterDirective = options?.adapterDirective ?? null;
  const adapterRequiredProof = options?.adapterRequiredProof ?? null;
  const sharedDiscovery = options?.sharedDiscovery ?? null;
  // Human-readable claim label for the discovery bus (e.g., "Claim 1: Mint .molt domain")
  const claimLabel = `Claim ${(options?.claimIndex ?? 0) + 1}: ${claim.claim}`;

  // ---- Langfuse claim span ----
  // Creates a span for this claim under the root trace. Ended in the finally block.
  const tracer = options?.tracer;
  const claimIndex = options?.claimIndex ?? 0;
  const claimSpan = tracer?.spanClaim(claimIndex, claim.claim);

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

  // Drain detection — set when the investigator detects a wallet drain (Phase 8).
  // Propagated to SingleClaimResult so the orchestrator can read it from pool results.
  let claimDrainReport: DrainReport | undefined;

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
  const investigationStops: Array<{
    phase: string;
    reason: string;
    detail?: string;
    stepsUsed: number;
    timedOut: boolean;
    guidanceRequested: boolean;
  }> = [];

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

  const recordInvestigatorStop = (phase: string, result: Awaited<ReturnType<typeof runInvestigatorLoop>>): void => {
    investigationStops.push({
      phase,
      reason: result.stopReason,
      ...(result.stopDetail ? { detail: result.stopDetail } : {}),
      stepsUsed: result.stepsUsed,
      timedOut: result.timedOut,
      guidanceRequested: result.guidanceRequested,
    });
    vlog.log(
      `[INVESTIGATOR_STOP] phase=${phase} reason=${result.stopReason}` +
        (result.stopDetail ? ` detail=${result.stopDetail}` : ''),
    );
  };

  const maybeFinalizeProviderOverload = (
    phase: string,
    result: Awaited<ReturnType<typeof runInvestigatorLoop>>,
  ): SingleClaimResult | null => {
    if (result.stopReason !== 'llm_error') return null;
    if (!result.stopDetail) return null;

    // Anthropic billing exhaustion — show a clear "service down" message
    if (isInsufficientCreditsMessage(result.stopDetail)) {
      reasonCode = 'RATE_LIMITED';
      confidence = confidenceFromEvidence('untestable', evidence);
      vlog.log(`[INSUFFICIENT_CREDITS] phase=${phase} — API credits exhausted, returning service-down fallback`);
      return finalizeClaim('untestable', INSUFFICIENT_CREDITS_USER_MESSAGE, reasonCode, confidence, preconditionsMissing);
    }

    // Anthropic 529 / overloaded — temporary capacity issue
    if (!isProviderOverloadMessage(result.stopDetail)) return null;

    reasonCode = 'RATE_LIMITED';
    confidence = confidenceFromEvidence('untestable', evidence);
    vlog.log(`[PROVIDER_OVERLOAD] phase=${phase} detected upstream 529/overload — returning untestable fallback`);
    return finalizeClaim('untestable', PROVIDER_OVERLOAD_USER_MESSAGE, reasonCode, confidence, preconditionsMissing);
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
      drainReport: claimDrainReport, // Phase 8: propagate drain report if detected
    };
  };

  const finalizeClaim = (
    status: ClaimStatus,
    evidenceText: string,
    code: ClaimReasonCode,
    confidenceScore: number,
    missing: string[] = [],
  ): SingleClaimResult => {
    let normalizedStatus = status;
    let normalizedEvidence = evidenceText;
    let normalizedCode = code;

    // Product policy: if prerequisites are missing, classify as untestable
    // and explain that the flow is unavailable in this beta environment.
    //
    // Exception: when the Judge returned 'larp' or 'broken' AND the investigator
    // gathered medium+ negative evidence (console errors, rate limits, broken UI),
    // the verdict is well-supported by concrete signals — not just "missing data."
    // In that case, preserve the Judge's verdict instead of downgrading to untestable.
    // This mirrors the data-dependency downgrade exception (step 10 below).
    const hasConcreteNegativeSignals = hasMediumOrStrongNegativeEvidence(evidence);
    const isWellSupportedNegativeVerdict = (status === 'larp' || status === 'broken') && hasConcreteNegativeSignals;
    if (missing.length > 0 && status !== 'verified' && !isWellSupportedNegativeVerdict) {
      normalizedStatus = 'untestable';
      if (
        normalizedCode === 'NEGATIVE_PROOF' ||
        normalizedCode === 'INSUFFICIENT_EVIDENCE' ||
        normalizedCode === 'SYSTEM_ERROR'
      ) {
        normalizedCode = 'MISSING_PRECONDITION';
      }
      normalizedEvidence = missing.join('. ') + (evidenceText ? `. ${evidenceText}` : '.');
    }

    // Budget-rejected swap: when a swap_tokens call was blocked because the funder
    // wallet didn't have enough SOL, the swap tool emits a budget evidence artifact.
    // Surface its payload instead of the generic "prerequisite(s) unavailable" text
    // so users understand WHY the claim couldn't be tested (funding, not a bug).
    const budgetArtifact = evidence.find((e) => e.claim_fragment === 'swap_tokens budget');
    if (normalizedStatus === 'untestable' && budgetArtifact) {
      normalizedEvidence = budgetArtifact.payload;
      normalizedCode = 'MISSING_PRECONDITION';
    }

    if (!claimEndLogged) {
      claimEndLogged = true;
      vlog.logStructured({
        runId,
        stage: 'claim_end',
        claim: claim.claim,
        status: normalizedStatus,
        reasonCode: normalizedCode,
        confidence: clampConfidence(confidenceScore),
        claimTypes,
        evidenceCount: evidence.length,
        stats,
        preconditionsMissing: missing,
        investigationStopCount: investigationStops.length,
        lastInvestigatorStop: investigationStops[investigationStops.length - 1],
      });
    }
    vlog.humanSection('CLAIM RESULT');
    vlog.human(`Claim: ${claim.claim}`);
    vlog.human(`Status: ${normalizedStatus}`);
    vlog.human(`Reason code: ${normalizedCode}`);
    vlog.human(`Confidence: ${clampConfidence(confidenceScore)}`);
    vlog.human(`Evidence summary: ${normalizedEvidence}`);
    if (missing.length > 0) {
      vlog.human(`Missing preconditions: ${missing.join(' | ')}`);
    }
    vlog.human(`Evidence artifacts captured: ${evidence.length}`);
    // End Langfuse claim span with the final verdict + investigation stop reasons.
    claimSpan?.end({
      output: {
        status: normalizedStatus,
        reasonCode: normalizedCode,
        confidence: clampConfidence(confidenceScore),
        investigationStops,
      },
    });
    vlog.human(
      `Deterministic stats: httpRequests=${stats.httpRequestAttempts}, uiExecAttempts=${stats.uiExecutionAttempts}, ` +
        `realtimeObserveMs=${stats.realtimeObservationMs}, realtimeProbes=${stats.realtimeConnectionProbes}`,
    );
    return buildClaimResult(normalizedStatus, normalizedEvidence, normalizedCode, confidenceScore, missing);
  };

  const tryFinalizeStrongPositiveLock = (phase: string): SingleClaimResult | null => {
    // Must have at least one strong positive (execution_succeeded or real_output_observed).
    if (!hasStrongPositiveProof(evidence)) return null;

    // Guard 1: if competing negative evidence exists (medium+), do NOT lock.
    // Let the Judge weigh positive vs negative signals instead of auto-verifying.
    // Example: WebSocket detected (strong positive) BUT "PURGED" status + disabled
    // buy button (medium negatives) — the Judge should see both sides.
    if (hasMediumOrStrongNegativeEvidence(evidence)) {
      vlog.log(
        `[SUCCESS_LOCK] strong positive at ${phase} BUT competing negative evidence exists — deferring to Judge`,
      );
      return null;
    }

    // Guard 2: wallet-transact claims require at least one UI execution attempt.
    // A WebSocket or ambient API call is NOT proof that buy/swap/stake works.
    // The investigator must have clicked a CTA, submitted a form, or triggered
    // a transaction-related UI action before we can lock as verified.
    if (claimTypes.includes('wallet-transact') && stats.uiExecutionAttempts === 0) {
      vlog.log(
        `[SUCCESS_LOCK] strong positive at ${phase} BUT wallet-transact lane with 0 UI execution attempts — ` +
          `deferring to Judge (WebSocket alone is not proof of transaction capability)`,
      );
      return null;
    }

    // Guard 3: realtime claims require at least one realtime verification attempt.
    // A static trading UI with charts is NOT proof that data is live — the
    // investigator must have observed a time-based change, probed a WebSocket,
    // or found strong evidence with a realtime-specific payload keyword.
    if (claimTypes.includes('realtime')) {
      const hasRealtimeProof =
        stats.realtimeObservationMs > 0 ||
        stats.realtimeConnectionProbes > 0 ||
        evidence.some(
          (e) =>
            e.type !== 'negative' &&
            e.strength === 'strong' &&
            (e.stage === 'execution_succeeded' || e.stage === 'real_output_observed') &&
            /websocket|eventsource|sse|stream|subscribe|poll|live.*data|real.?time/i.test(e.payload),
        );
      if (!hasRealtimeProof) {
        vlog.log(
          `[SUCCESS_LOCK] strong positive at ${phase} BUT realtime lane with no realtime proof — ` +
            `deferring to Judge (UI screenshot alone is not proof of live data)`,
        );
        return null;
      }
    }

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
    vlog.logStructured({ runId, stage: 'claim_start', claim: claim.claim, claimTypes });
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

      // Fix #17: Detect sites that are down on initial navigation.
      // Covers three cases:
      //   1. Hard network errors (DNS, connection refused) — page.goto() throws
      //   2. Navigation timeouts — page.goto() throws
      //   3. Server errors (502, 503, etc.) — page.goto() succeeds but returns 5xx
      // Cases 1+2 are caught in the catch block. Case 3 is checked after via the
      // response status — Playwright doesn't throw on HTTP error codes, so a 502
      // page loads "successfully" and we must check the status explicitly.
      // Mid-investigation timeouts (from goto_url tool) are handled separately by
      // gotoUrl.ts and do NOT flow through this path.
      let navResponse: Awaited<ReturnType<Page['goto']>> = null;
      try {
        navResponse = await page.goto(parsed.href, { waitUntil: 'domcontentloaded', timeout: PAGE_LOAD_TIMEOUT });
      } catch (navError: any) {
        if (isTimeoutError(navError) || isHardUnreachableSiteError(navError)) {
          const retryCheck = await confirmPersistentUnreachable(
            page,
            baseUrl,
            navError,
            vlog,
            isTimeoutError(navError), // treatTimeoutAsHard — only when the initial error was a timeout
          );
          if (retryCheck.persisted) {
            reasonCode = 'ACCESS_BLOCKED';
            confidence = 0.85;
            return finalizeClaim(
              'site_not_functioning',
              "The website couldn't be reached.",
              reasonCode,
              confidence,
              preconditionsMissing,
            );
          }
          // Retry succeeded — site was slow but loaded. Continue investigation.
          vlog.log(`[NAV_TIMEOUT] Initial navigation failed but retry succeeded — continuing`);
        } else {
          // Non-timeout, non-hard-unreachable error — re-throw to the outer catch
          throw navError;
        }
      }

      // Case 3: Server returned a 5xx error page (502 Bad Gateway, 503 Service Unavailable, etc.).
      // Playwright loads these without throwing — the HTML shell arrives and DOMContentLoaded fires.
      // Without this check the agent would run preflight + investigator on a dead error page.
      //
      // Can't reuse confirmPersistentUnreachable here because that function's guard clause
      // only accepts network-level errors and timeouts, and its retry only checks whether
      // the retry *throws* — a persistent 502 retry would "succeed" silently.
      // Instead we retry inline and check the retry's HTTP status directly.
      const navStatus = navResponse?.status() ?? 0;
      if (navStatus >= 500) {
        vlog.log(
          `[NAV_5XX] Initial navigation returned HTTP ${navStatus} — ` +
            `retrying after ${UNREACHABLE_RETRY_BACKOFF_MS}ms backoff`,
        );
        try {
          await page.waitForTimeout(UNREACHABLE_RETRY_BACKOFF_MS);
        } catch {
          /* ignore */
        }

        // Retry navigation — check both thrown errors (timeout/network) AND HTTP status.
        let retryDown = false;
        try {
          const retryResponse = await page.goto(ensureHttps(baseUrl), {
            waitUntil: 'domcontentloaded',
            timeout: UNREACHABLE_RETRY_TIMEOUT_MS,
          });
          const retryStatus = retryResponse?.status() ?? 0;
          retryDown = retryStatus >= 500;
          if (retryDown) {
            vlog.log(`[NAV_5XX] Retry also returned HTTP ${retryStatus} — site is down`);
          }
        } catch (retryErr: any) {
          // Retry threw (timeout or network error) — site is definitely down.
          retryDown = true;
          vlog.log(`[NAV_5XX] Retry threw: ${retryErr.message} — site is down`);
        }

        if (retryDown) {
          reasonCode = 'ACCESS_BLOCKED';
          confidence = 0.85;
          return finalizeClaim(
            'site_not_functioning',
            "The website couldn't be reached.",
            reasonCode,
            confidence,
            preconditionsMissing,
          );
        }
        // Retry returned a healthy response — transient 5xx, continue investigation.
        vlog.log(`[NAV_5XX] Retry succeeded — treating HTTP ${navStatus} as transient`);
      }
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
      preconditionsMissing = ["The site's security system (CAPTCHA) blocked Qualty from accessing it"];
      return finalizeClaim(
        'untestable',
        "The site's security system (CAPTCHA) blocked Qualty from accessing it.",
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
    // `let` instead of `const` — these may be reassigned if a consent gate is
    // detected and resolved in preflight (section 3b below).
    let [initialScreenshot, initialSnapshot] = await Promise.all([takeScreenshot(page), extractDOM(page)]);
    let initialDOM = initialSnapshot.full;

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

    // ---- 3b. Consent gate preflight resolution ----
    // Detect consent gates (terms checkboxes + disabled CTAs like "I'm ready to play")
    // BEFORE the investigator starts. Resolving them here means the LLM's first
    // screenshot is clean — no wasted step reasoning about the consent modal,
    // and no stale-ref penalty when the modal is dismissed mid-step.
    //
    // The in-loop consent gate detection (investigator.ts line ~1697) remains as
    // a fallback for SPAs that show consent on subsequent navigation.
    const preflightConsentGate = await detectConsentGate(page, initialSnapshot, vlog);
    if (preflightConsentGate.detected) {
      vlog.section('CONSENT GATE PREFLIGHT');
      const unlocked = await resolveConsentGatePreflight(page, preflightConsentGate, initialSnapshot, vlog);

      if (unlocked) {
        // Consent gate resolved — re-take screenshot + snapshot so the
        // strategist and investigator see the clean post-consent page.
        const [freshScreenshot, freshSnapshot] = await Promise.all([takeScreenshot(page), extractDOM(page)]);
        initialScreenshot = freshScreenshot;
        initialSnapshot = freshSnapshot;
        initialDOM = freshSnapshot.full;
        vlog.log(
          `[CONSENT_PREFLIGHT] Resolved — clean snapshot ready ` +
            `(${freshSnapshot.full.length} chars, ${freshSnapshot.refs.size} refs)`,
        );
      } else {
        // Preflight resolution failed — the investigator's in-loop detection
        // will pick it up on the first step and retry with its full toolkit.
        vlog.log('[CONSENT_PREFLIGHT] Resolution failed — investigator will handle it');
      }
    }

    // ---- 4. Find relevant learnings ----
    const relevantLearnings = findRelevantLearnings(claim.claim, learnings);
    usedLearningIds = relevantLearnings.map((l) => l.id);
    if (relevantLearnings.length > 0) {
      vlog.log(`Relevant learnings: ${relevantLearnings.map((l) => l.site_pattern).join(', ')}`);
    }

    // ---- 4a. Stuck-loading detection ----
    // Catches SPAs where the HTML shell loaded (DOMContentLoaded fired, tech signals present)
    // but the JS app never hydrated — the page is stuck on a loading spinner/bar.
    // This runs BEFORE the stale UI check because stuck-loading pages have tech signals
    // (which disqualify them from stale UI) but zero rendered interactive elements.
    const preStuckInteractivity = analyzeInteractivity(initialSnapshot.refs);
    const stuckLoading = await detectStuckLoading(preflight, preStuckInteractivity, initialSnapshot, page, vlog);
    if (stuckLoading.stuck) {
      vlog.section('STUCK LOADING SHORT-CIRCUIT');
      vlog.log(
        `SPA framework detected (${preflight.techSignals.join(', ')}) but page never rendered. ` +
          `Interactive elements: ${preStuckInteractivity.totalInteractive}`,
      );
      vlog.human('Site appears stuck loading — SPA framework detected but page never rendered interactive content.');

      evidence.push({
        type: 'negative',
        stage: 'negative',
        claim_fragment: claim.claim,
        location: page.url(),
        payload:
          'Site stuck on loading state: SPA framework detected but page never rendered interactive content. ' +
          'Loading indicator persisted after extended wait.',
        strength: 'strong',
      });

      reasonCode = 'SITE_LOAD_STALLED';
      confidence = 0.75;
      return finalizeClaim(
        'broken',
        'The website started loading but never finished displaying content.',
        reasonCode,
        confidence,
      );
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

        strategy = `\
PREFLIGHT REPORT:\n${preflightText}\n\nLEARNINGS:\n${learningsText}\n\n${laneText}\n\n${adapterText}`;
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
          tracer,
          claimSpan,
        );
        sonnetInputTokens += strategistResult.inputTokens;
        sonnetOutputTokens += strategistResult.outputTokens;
        sonnetCalls++;
        recordSonnetUsage(strategistResult.inputTokens, strategistResult.outputTokens);

        const laneText = `Claim lanes: ${claimTypes.join(', ')}`;
        const adapterText = adapterHints.length > 0 ? `Adapter hints: ${adapterHints.join(' | ')}` : '';
        strategy = [strategistResult.strategy, laneText, adapterText].filter(Boolean).join('\n');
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
        { allowOpusFallback: !softCapReached() && !hardCapReached(), adapterDirective, sharedDiscovery, claimLabel },
        walletContext, // Thread wallet context to executeTool for connect_wallet / get_wallet_balance
        tracer, // Langfuse tracer (null when disabled)
        claimSpan, // Langfuse claim span (undefined when disabled)
      );
      recordInvestigatorStop('initial', investigatorResult);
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

      // Capture auth gate state from the Investigator — bidirectional update.
      // The investigator clears authBlocked when strong execution evidence shows
      // the auth wall was successfully bypassed. Allow both setting AND clearing.
      authBlocked = investigatorResult.authBlocked;
      if (investigatorResult.authType) {
        authType = investigatorResult.authType;
      }
      // Capture drain report from the Investigator (Phase 8)
      if (investigatorResult.drainReport) {
        claimDrainReport = investigatorResult.drainReport;
      }
      claimClockStartTime = investigatorResult.claimClockStartTime;
      claimTimedOut = claimTimedOut || investigatorResult.timedOut;
      const providerOverloadFromInitial = maybeFinalizeProviderOverload('initial', investigatorResult);
      if (providerOverloadFromInitial) return providerOverloadFromInitial;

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
              tracer,
              claimSpan,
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
                { allowOpusFallback: !softCapReached() && !hardCapReached(), adapterDirective, sharedDiscovery, claimLabel },
                walletContext,
                tracer, // Langfuse tracer
                claimSpan, // Langfuse claim span
              );
              recordInvestigatorStop('post_opus_guidance', postOpusResult);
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
              const providerOverloadFromPostOpus = maybeFinalizeProviderOverload('post_opus_guidance', postOpusResult);
              if (providerOverloadFromPostOpus) return providerOverloadFromPostOpus;
              // Capture drain report from post-Opus investigator run (Phase 8)
              if (postOpusResult.drainReport) claimDrainReport = postOpusResult.drainReport;
              investigatorResult = postOpusResult;
              // Update auth state from post-Opus run (same bidirectional pattern)
              authBlocked = postOpusResult.authBlocked;
              if (postOpusResult.authType) authType = postOpusResult.authType;
            }
          } catch (opusErr: any) {
            const opusErrorMessage = opusErr?.message || String(opusErr);
            vlog.log(`[OPUS_GUIDANCE] advisor failed: ${opusErrorMessage} — continuing without Opus guidance`);
          }
        }
      }

      // ---- 7b. Ambient monitor summary — inject before Judge ----
      // Append high-level signals from the passive console + network monitors.
      // WebSocket detection strength depends on claim lanes:
      //   - realtime lane: strong/real_output_observed (WebSocket IS the feature)
      //   - all other lanes: medium/interaction_possible (site is alive, but
      //     WebSocket doesn't prove the specific feature works — e.g., a live chat
      //     WebSocket is not proof that buying tickets works)
      // Excessive console errors suggest a broken app.
      if (monitors) {
        if (monitors.network.hasWebSocket()) {
          // Lane-aware WebSocket evidence — only strong for realtime claims
          const isRealtimeLane = claimTypes.includes('realtime');
          const wsStage: EvidenceArtifact['stage'] = isRealtimeLane ? 'real_output_observed' : 'interaction_possible';
          const wsStrength: EvidenceArtifact['strength'] = isRealtimeLane ? 'strong' : 'medium';
          const wsPayload = isRealtimeLane
            ? 'Active WebSocket connection detected — live data streaming confirmed'
            : 'Active WebSocket connection detected — site has live infrastructure, but not proof of claimed feature';

          evidence.push({
            type: 'api',
            stage: wsStage,
            claim_fragment: claim.claim,
            location: page.url(),
            payload: wsPayload,
            strength: wsStrength,
          });
          vlog.log(
            `[MONITOR] WebSocket detected — ` +
              `${isRealtimeLane ? 'strong (realtime lane)' : 'medium (non-realtime lane)'}`,
          );
        }
        // Only flag excessive JS crash errors (>5) — a few console warnings are normal.
        // Filter with isCrashError() to match the per-action filter in executeTool.ts:
        // only real JS crashes (TypeError, uncaught, etc.) become negative evidence.
        // Generic resource errors (ERR_FAILED, ERR_BLOCKED_BY_CLIENT) are noise on
        // virtually every web app and should not block success-lock.
        const totalConsoleErrors = monitors.console
          .getErrors()
          .filter((e) => e.type === 'error' || e.type === 'pageerror')
          .filter((e) => isCrashError(e.text));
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

    // Lane correction was removed — the evidence gate now only evaluates lanes
    // the investigator was given upfront (from initial text-based classification).
    // Post-investigation lane expansion caused spurious evidence gate failures
    // because the investigator was never told to cover the newly-added lanes.

    // ---- 7b2. External platform declaration check ----
    // If the investigator called declare_untestable, the evidence contains an artifact
    // with claim_fragment starting with "external platform:". Short-circuit to untestable
    // and skip the evidence gate, Judge, and all downstream processing.
    const externalPlatformEvidence = evidence.find(
      (e) => typeof e.claim_fragment === 'string' && e.claim_fragment.startsWith('external platform:'),
    );
    if (externalPlatformEvidence) {
      vlog.log(`[EXTERNAL_PLATFORM] Claim declared untestable — ${externalPlatformEvidence.payload}`);
      return finalizeClaim(
        'untestable',
        externalPlatformEvidence.payload,
        'EXTERNAL_PLATFORM',
        0.9,
        preconditionsMissing,
      );
    }

    // ---- 7b2b. Credential-blocked declaration check ----
    // If the investigator called declare_credential_blocked, the evidence contains an artifact
    // with claim_fragment starting with "credential blocked:". Short-circuit to untestable
    // and skip the evidence gate, Judge, and all downstream processing.
    const credentialBlockedEvidence = evidence.find(
      (e) => typeof e.claim_fragment === 'string' && e.claim_fragment.startsWith('credential blocked:'),
    );
    if (credentialBlockedEvidence) {
      vlog.log(`[CREDENTIAL_BLOCKED] Claim declared untestable — ${credentialBlockedEvidence.payload}`);
      return finalizeClaim(
        'untestable',
        credentialBlockedEvidence.payload,
        'THIRD_PARTY_CREDENTIALS',
        0.9,
        preconditionsMissing,
      );
    }

    // ---- 7b2c. Budget-limited declaration check ----
    // If the investigator called declare_budget_limited, the evidence contains an artifact
    // with claim_fragment starting with "budget limited:". Short-circuit to untestable
    // and skip the evidence gate, Judge, and all downstream processing.
    const budgetLimitedEvidence = evidence.find(
      (e) => typeof e.claim_fragment === 'string' && e.claim_fragment.startsWith('budget limited:'),
    );
    if (budgetLimitedEvidence) {
      vlog.log(`[BUDGET_LIMITED] Claim declared untestable — ${budgetLimitedEvidence.payload}`);

      // Publish to the shared discovery bus so sibling claims can see this budget block.
      // Sibling claims whose features depend on the same action (e.g., minting a domain)
      // can immediately declare budget-limited instead of wasting steps rediscovering the block.
      const sharedDiscovery = options?.sharedDiscovery;
      if (sharedDiscovery) {
        const claimLabel = `Claim ${(options?.claimIndex ?? 0) + 1}: ${claim.claim}`;
        // Extract the action name from the evidence fragment ("budget limited: mint .molt domain" → "mint .molt domain")
        const action = budgetLimitedEvidence.claim_fragment.replace(/^budget limited:\s*/i, '');
        sharedDiscovery.publish({
          type: 'budget_blocked',
          action,
          reason: budgetLimitedEvidence.payload,
          fromClaim: claimLabel,
          publishedAt: new Date().toISOString(),
        });
        vlog.log(`[SHARED_DISCOVERY] Published budget block: action="${action}" (bus size: ${sharedDiscovery.size})`);
      }

      return finalizeClaim(
        'untestable',
        budgetLimitedEvidence.payload,
        'WALLET_BUDGET_EXCEEDED',
        0.9,
        preconditionsMissing,
      );
    }

    // ---- 7b3. Classifier-based external platform safety net ----
    // When the LLM files negative evidence instead of calling declare_untestable,
    // the early-exit gate kills investigation and the Judge would produce a false "larp."
    // This deterministic check catches claims with the 'external-platform' lane that
    // had no success evidence. If the investigator DID find web-based success evidence
    // (e.g., a public API or dashboard), the safety net doesn't fire and the Judge
    // evaluates normally — allowing legitimate verification of partially-web-testable claims.
    if (claimTypes.includes('external-platform') && !externalPlatformEvidence) {
      const activation = computeActivationState(evidence);
      if (!activation.hasSuccessOrRealOutput) {
        const platformName = detectPlatformName(claim);
        vlog.log(`[EXTERNAL_PLATFORM_SAFETY_NET] Detected "${platformName}" — no success evidence`);
        return finalizeClaim(
          'untestable',
          `Qualty verifies claims by interacting with websites in a real browser. ` +
            `This claim describes a feature on ${platformName} — a platform Qualty cannot access or interact with. ` +
            `This does not mean the feature is fake, only that Qualty cannot verify it automatically.`,
          'EXTERNAL_PLATFORM',
          0.85,
          preconditionsMissing,
        );
      }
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

    const gate = evaluateEvidenceGate(claimTypes, evidence, stats);
    if (!gate.met) {
      vlog.log(`[EVIDENCE_GATE] unmet: ${gate.unmetRules.join(' | ')} — proceeding to verdict handling`);
    }

    ingressProofState = evaluateIngressProof({
      claim,
      claimTypes,
      dataDependency,
      evidence,
      preflight,
      stats,
    });
    vlog.log(`[INGRESS_PROOF] ${summarizeIngressProof(ingressProofState)}`);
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

    if (!gate.met || evidence.length === 0) {
      const lockedAtGate = tryFinalizeStrongPositiveLock('evidence-gate');
      if (lockedAtGate) return lockedAtGate;

      // ---- Sibling budget block safety net ----
      // When the evidence gate is unmet AND a sibling published a budget block AND
      // this claim never achieved execution, the most likely explanation is that
      // the same budget wall blocked this claim indirectly (e.g., the feature
      // requires minting a domain, which a sibling already proved is too expensive).
      // Without this check, the claim falls through to producerPathBroken logic
      // and gets a false "larp" based on 404s from guessed doc URLs.
      if (sharedDiscovery && !activation.hasAttempt) {
        const siblingBudgetBlocks = sharedDiscovery
          .getForSibling(claimLabel)
          .filter((e) => e.type === 'budget_blocked');
        if (siblingBudgetBlocks.length > 0) {
          const block = siblingBudgetBlocks[0];
          const detail =
            `Sibling claim (${block.fromClaim}) could not complete "${block.action}" due to insufficient wallet balance. ` +
            `This claim was not directly testable without that prerequisite. ${block.reason}`;
          vlog.log(
            `[SIBLING_BUDGET_SAFETY_NET] No execution attempt + sibling budget block from ${block.fromClaim} → budget_limited`,
          );
          return finalizeClaim('untestable', detail, 'WALLET_BUDGET_EXCEEDED', 0.85, preconditionsMissing);
        }
      }

      if (evidence.length === 0) {
        MetricsRecorder.getInstance().incZeroEvidenceJudge();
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

      const postReason = refreshedPreconditions.reasonCode ?? postPreconditions.reasonCode;
      const gateReason = (gate.reasonCode || 'INSUFFICIENT_EVIDENCE') as ClaimReasonCode;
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
            ? refreshedIngressProof.brokenSignals.map((s) => humanizePayload(s)).join(' ')
            : summarizeNegativeEvidence(evidence);
        return finalizeClaim('larp', ingressSummary, reasonCode, confidence, preconditionsMissing);
      }
      reasonCode = resolveReasonCodeWithPrecedence(
        'untestable',
        evidence,
        postReason,
        gateReason,
        allowNegativeProofReason,
      );
      confidence = confidenceFromEvidence('untestable', evidence);
      const emptyStateSignal = evidence.find((e) => EMPTY_UI_STATE_HINT.test(`${e.location} ${e.payload}`));
      const apiFailureSignal = evidence.find((e) => API_FAILURE_HINT.test(`${e.location} ${e.payload}`));
      const hasApiIntent =
        claimTypes.includes('api') ||
        /api|endpoint|http|request|token|bearer|header|json|graphql|webhook|status code/i.test(
          `${claim.claim} ${claim.passCondition}`,
        ) ||
        evidence.some((e) => e.type === 'api');
      const detailParts: string[] = [];
      // Preconditions are already human-readable sentences from preconditionEngine.
      // When no preconditions exist, explain per-lane why the evidence gate wasn't met.
      if (preconditionsMissing.length === 0) {
        if (gate.unmetLanes.includes('ui')) {
          detailParts.push(
            'No interactive elements (buttons, forms, or inputs) for this feature were found on the page.',
          );
        }
        if (gate.unmetLanes.includes('api')) {
          detailParts.push('No API endpoints for this feature were found or tested.');
        }
        if (gate.unmetLanes.includes('realtime')) {
          detailParts.push('No live data stream or real-time connection was detected for this feature.');
        }
      }
      if (dataDependency.datasetDependency === 'required' && preconditionsMissing.length === 0) {
        // Only add data-dependency detail when preconditions don't already cover it
        if (refreshedIngressProof.producerPathBlockedByAuth) {
          detailParts.push("The data source requires authentication Qualty doesn't have.");
        } else if (refreshedIngressProof.producerPathUnavailable) {
          detailParts.push("This feature needs live data that wasn't available during the scan.");
        } else if (!refreshedIngressProof.producerPathFound) {
          detailParts.push('No data source was found to populate this feature.');
        }
      }
      if (gate.unmetLanes.includes('ui') && stats.uiExecutionAttempts === 0 && preconditionsMissing.length > 0) {
        detailParts.push(
          'No interactive elements (buttons, forms, or inputs) for this feature were found on the page.',
        );
      }
      if (emptyStateSignal) {
        detailParts.push('The page was empty — no content was loaded to test against.');
      }
      if (apiFailureSignal) {
        detailParts.push('The API behind this feature returned errors.');
      } else if (hasApiIntent && stats.httpRequestAttempts === 0) {
        detailParts.push('No working API was found to power this feature.');
      }
      const detail = detailParts.join(' ');

      // When strong positive evidence exists (real_output_observed/execution_succeeded),
      // do NOT auto-finalize as untestable — let the Judge weigh the evidence.
      // This handles cases where a lane (e.g. api lane from initial classification)
      // fails the evidence gate but the primary lane (ui) has conclusive proof.
      if (hasStrongPositiveProof(evidence)) {
        vlog.log(
          `[EVIDENCE_GATE] gate unmet but strong positive evidence exists — proceeding to Judge instead of untestable`,
        );
      } else {
        return finalizeClaim('untestable', detail, reasonCode, confidence, preconditionsMissing);
      }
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
      tracer,
      claimSpan,
      adapterRequiredProof,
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
        forcedEvidenceSummary = "Qualty couldn't determine a clear next step for testing this feature.";
      } else if (hardCapReached()) {
        forcedStatus = 'untestable';
        reasonCode = 'TIME_BUDGET_EXHAUSTED';
        forcedEvidenceSummary = 'Qualty ran out of its investigation budget before it could re-test this feature.';
      } else if (softCapReached()) {
        forcedStatus = 'untestable';
        reasonCode = 'INSUFFICIENT_EVIDENCE';
        forcedEvidenceSummary = 'Qualty ran out of its investigation budget before it could re-test this feature.';
      } else {
        const sanitizedFeedback = finalVerdict.feedback.replace(/@e\d+/g, '[ref removed]');
        const canExecuteRetry = isExecutableJudgeFeedback(sanitizedFeedback);
        const hasDeltaPlan = hasExpectedEvidenceDelta(sanitizedFeedback);
        if (!canExecuteRetry || !hasDeltaPlan) {
          forcedStatus = 'untestable';
          reasonCode = 'INSUFFICIENT_EVIDENCE';
          forcedEvidenceSummary = "Qualty couldn't determine a clear next step for testing this feature.";
        } else {
          const retryRemainingMs = getClaimRemainingMs();
          if (claimTimedOut || retryRemainingMs <= 0) {
            claimTimedOut = true;
            forcedStatus = 'untestable';
            reasonCode = 'TIME_BUDGET_EXHAUSTED';
            forcedEvidenceSummary = 'Qualty ran out of time to test this feature.';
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
              { allowOpusFallback: !softCapReached() && !hardCapReached(), adapterDirective, sharedDiscovery, claimLabel },
              walletContext,
              tracer, // Langfuse tracer
              claimSpan, // Langfuse claim span
            );
            recordInvestigatorStop('judge_retry', retryResult);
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
            const providerOverloadFromRetry = maybeFinalizeProviderOverload('judge_retry', retryResult);
            if (providerOverloadFromRetry) return providerOverloadFromRetry;
            // Capture drain report from retry run (Phase 8)
            if (retryResult.drainReport) claimDrainReport = retryResult.drainReport;

            const hasMeaningfulDelta = hasMediumOrStrongEvidenceDelta(evidenceBeforeRetry, evidence);
            if (!hasMeaningfulDelta) {
              MetricsRecorder.getInstance().incRetryNoNewEvidence();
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
                    tracer,
                    claimSpan,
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
                      { allowOpusFallback: !softCapReached() && !hardCapReached(), adapterDirective, sharedDiscovery, claimLabel },
                      walletContext,
                      tracer, // Langfuse tracer
                      claimSpan, // Langfuse claim span
                    );
                    recordInvestigatorStop('post_opus_auto_escalation', postEscalationResult);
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
                    const providerOverloadFromPostEscalation = maybeFinalizeProviderOverload(
                      'post_opus_auto_escalation',
                      postEscalationResult,
                    );
                    if (providerOverloadFromPostEscalation) return providerOverloadFromPostEscalation;
                    // Capture drain report from post-escalation run (Phase 8)
                    if (postEscalationResult.drainReport) claimDrainReport = postEscalationResult.drainReport;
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
                tracer,
                claimSpan,
                adapterRequiredProof,
              );
              sonnetInputTokens += retryJudgeResult.inputTokens;
              sonnetOutputTokens += retryJudgeResult.outputTokens;
              sonnetCalls++;
              recordSonnetUsage(retryJudgeResult.inputTokens, retryJudgeResult.outputTokens);

              finalVerdict = retryJudgeResult.verdict;

              // Guard: if the retry Judge ALSO returns 'retry', force untestable.
              // We only retry once — a second 'retry' means the Judge can't decide.
              if (finalVerdict.status === 'retry') {
                forcedStatus = 'untestable';
                reasonCode = 'INSUFFICIENT_EVIDENCE';
                forcedEvidenceSummary = "Qualty couldn't gather enough evidence after multiple investigation attempts.";
                vlog.log('[JUDGE_RETRY_GUARD] double-retry resolved as untestable');
              }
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

    // Data-dependency downgrade: if the Judge says "larp" but the site's data
    // pipeline isn't deterministically broken (e.g., empty marketplace with no listings),
    // downgrade to "untestable" — the feature MIGHT work with real data.
    //
    // Exception: if the investigator reported medium+ negative evidence (e.g., terminal
    // PURGED state, all buttons disabled), the Judge's "larp" verdict is well-supported
    // and should NOT be overridden. The issue isn't "no data" — it's "feature is broken."
    if (
      terminalStatus === 'larp' &&
      dataDependency.datasetDependency === 'required' &&
      !ingressProofState.producerPathBroken &&
      !hasMediumOrStrongNegativeEvidence(evidence)
    ) {
      terminalStatus = 'untestable';
      terminalEvidence =
        `${terminalEvidence} ` +
        "This feature may work with real data, but Qualty couldn't confirm whether the underlying " +
        'system is broken or just empty.';
    }
    const defaultFallbackReason: ClaimReasonCode =
      terminalStatus === 'verified'
        ? 'REAL_OUTPUT_OBSERVED'
        : terminalStatus === 'broken'
          ? 'NEGATIVE_PROOF'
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
    // finalizeClaim handles claim span closure for all mapped error outcomes.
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
          'The website went offline while Qualty was testing this feature.',
          reasonCode,
          confidence,
          preconditionsMissing,
        );
      }

      reasonCode = 'ACCESS_BLOCKED';
      confidence = 0.65;
      return finalizeClaim(
        'site_not_functioning',
        'The website temporarily went offline while Qualty was testing this feature.',
        reasonCode,
        confidence,
        preconditionsMissing,
      );
    }

    const fallbackErrorMessage = err instanceof Error ? err.message : String(err);
    if (isInsufficientCreditsMessage(fallbackErrorMessage)) {
      reasonCode = 'RATE_LIMITED';
      confidence = confidenceFromEvidence('untestable', evidence);
      return finalizeClaim('untestable', INSUFFICIENT_CREDITS_USER_MESSAGE, reasonCode, confidence, preconditionsMissing);
    }
    if (isProviderOverloadMessage(fallbackErrorMessage)) {
      reasonCode = 'RATE_LIMITED';
      confidence = confidenceFromEvidence('untestable', evidence);
      return finalizeClaim('untestable', PROVIDER_OVERLOAD_USER_MESSAGE, reasonCode, confidence, preconditionsMissing);
    }

    reasonCode = getFallbackReasonForError(err);
    confidence = 0.15;
    return finalizeClaim(
      'inconclusive',
      'Something went wrong while testing this feature.',
      reasonCode,
      confidence,
      preconditionsMissing,
    );
  }
}

// ============================================
// Shared resource blocking — context-level route handler
// ============================================
// Blocks fonts, video/audio media, and analytics/tracking scripts on ALL pages
// in the browser context (both preflight and claim pages).
//
// WHY CONTEXT-LEVEL (not page-level):
//   BrowserContext.route('**/*') applies to every page created from that context.
//   This is DRY — one registration covers preflight, claim pages, and any future
//   pages. No need to duplicate route handlers on each page.
//
// WHY ANALYTICS ARE BLOCKED:
//   Tracking scripts (Google Analytics, Facebook Pixel, Segment, etc.) slow page
//   loads and provide no benefit for claim verification. Blocking them makes pages
//   load faster and reduces network noise in the NetworkMonitor.
//
// WHY SOCIAL WIDGETS ARE ALLOWED:
//   Claims may reference embedded tweets, Discord widgets, or other social embeds.
//   Blocking twitter.com or discord.com domains would break those verifications.
//
// WHY IMAGES ARE ALLOWED:
//   Some claims reference visual content (charts, screenshots, logos). Blocking
//   images would prevent the agent from verifying those claims.

// Conservative list of pure analytics/tracking domains.
// Only domains that serve tracking scripts — NO social widget or content domains.
// O(1) Set lookup for fast hostname matching in the route handler.
const TRACKING_DOMAINS = new Set([
  // Google Analytics / Tag Manager
  'www.google-analytics.com',
  'google-analytics.com',
  'www.googletagmanager.com',
  'googletagmanager.com',
  'analytics.google.com',
  // Facebook Pixel (connect.facebook.net serves the tracking pixel script;
  // www.facebook.com is NOT included — it hosts social embeds too)
  'connect.facebook.net',
  // Segment (CDP — customer data platform)
  'cdn.segment.com',
  'api.segment.io',
  // Mixpanel
  'cdn.mxpnl.com',
  'api-js.mixpanel.com',
  // Hotjar (heatmaps + session recordings)
  'static.hotjar.com',
  'script.hotjar.com',
  // HubSpot analytics
  'js.hs-analytics.net',
  'js.hsforms.net',
  // LinkedIn tracking pixel
  'snap.licdn.com',
  'px.ads.linkedin.com',
  // Bing / Microsoft tracking
  'bat.bing.com',
  // Pinterest tracking pixel
  'ct.pinterest.com',
  // TikTok analytics
  'analytics.tiktok.com',
  // Snapchat tracking
  'sc-static.net',
  'tr.snapchat.com',
  // Google Ads / DoubleClick
  'pagead2.googlesyndication.com',
  'adservice.google.com',
  'securepubads.g.doubleclick.net',
  'stats.g.doubleclick.net',
  // Error tracking (not needed for verification — agent has its own error capture)
  'browser.sentry-cdn.com',
  'js.sentry-cdn.com',
  'o0.ingest.sentry.io',
  // Session replay / heatmaps
  'cdn.mouseflow.com',
  'cdn.logrocket.io',
  'cdn.lr-in-prod.com',
  'app.posthog.com',
  'us.i.posthog.com',
]);

/**
 * shouldBlockRequest — pure function that decides whether a network request should be blocked.
 *
 * Rules (per locked decisions in CONTEXT.md):
 *   1. Fonts → BLOCK (system fonts suffice for text-based verification)
 *   2. Video/audio media → BLOCK (agent can't process video/audio, saves bandwidth)
 *   3. Scripts from TRACKING_DOMAINS → BLOCK (faster loads, no tracking benefit)
 *   4. Everything else (images, stylesheets, documents, XHR, fetch) → ALLOW
 *
 * @param resourceType - Playwright resource type string ('font', 'media', 'script', 'image', etc.)
 * @param url - Full URL of the request being intercepted
 * @returns true if the request should be blocked (aborted), false to allow it
 */
function shouldBlockRequest(resourceType: string, url: string): boolean {
  // Block fonts on all pages — system fonts are sufficient for text-based verification.
  // This saves bandwidth and avoids CORS / font-loading delays.
  if (resourceType === 'font') return true;

  // Block video/audio media — the agent cannot process media content,
  // and these are often large files that slow down page loads significantly.
  if (resourceType === 'media') return true;

  // Block analytics/tracking scripts by checking the hostname against our
  // conservative blocklist. Only scripts (not other resource types) are checked
  // because analytics load via <script> tags, not images or stylesheets.
  if (resourceType === 'script') {
    try {
      // Parse the URL to extract the hostname for O(1) Set lookup
      const hostname = new URL(url).hostname;
      return TRACKING_DOMAINS.has(hostname);
    } catch {
      // If URL parsing fails (malformed URL), keep the request rather than
      // accidentally blocking legitimate scripts
      return false;
    }
  }

  // Allow everything else: images, stylesheets, documents, XHR, fetch, websockets, etc.
  return false;
}

/**
 * setupRouteBlocking — registers a context-level route handler that applies to ALL pages.
 *
 * Must be called ONCE after getContext() resolves and BEFORE any pages are created.
 * Every page opened from this context (via context.newPage()) will automatically
 * inherit this route handler — no per-page registration needed.
 *
 * @param context - The shared BrowserContext from getContext()
 */
async function setupRouteBlocking(context: BrowserContext): Promise<void> {
  // context.route('**/*') intercepts EVERY network request on ALL pages in this context.
  // This is the key difference from page.route() — it's a single registration point
  // that covers preflight pages, claim pages, and any future pages automatically.
  await context.route('**/*', (route) => {
    const request = route.request();
    if (shouldBlockRequest(request.resourceType(), request.url())) {
      // Abort blocked requests — Playwright silently drops them (no network error to the page)
      return route.abort();
    }
    // Allow all non-blocked requests to proceed normally
    return route.continue();
  });
}

// ============================================
// setupClaimPage — Per-claim page setup helper
// ============================================
// Creates a new page from the shared context and configures it with:
// - Dialog dismiss handler
// - Fresh ambient monitors (console + network)
//
// NOTE: Resource blocking (fonts, media, analytics) is handled at the CONTEXT
// level by setupRouteBlocking() — no per-page route handler needed here.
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
  // Open a new tab in the shared context.
  // Resource blocking is already active via context-level route handler
  // registered by setupRouteBlocking() — no page.route() needed.
  const page = await context.newPage();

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
// runCleanup — Fire-and-forget wallet cleanup (PARA-02)
// ============================================
// Extracted from the old `finally` block. Handles:
//   1. Close browser context (all remaining pages)
//   2. Token sellback (best-effort, swaps acquired tokens back to SOL via Jupiter)
//   3. SOL reclaim with SINGLE retry (per locked decision: "retries once on failure")
//   4. Keypair zeroing (always, even if reclaim failed)
//
// Called as fire-and-forget (`void runCleanup(...).catch(...)`) AFTER the result
// is assembled and BEFORE the function returns. This means the result reaches
// the BullMQ worker immediately — cleanup continues in the background.
//
// Per locked decision: cleanup is fully silent to users. All logs go to console.error
// or vlog.log() (server-side only). Failures never surface to the frontend.
//
// Safety net: the recovery file entry (written during wallet funding) persists until
// reclaim succeeds and removeSession() is called. If cleanup fails entirely, the
// orphaned wallet will be reclaimed on the next server startup via recoverOrphanedWallets().
async function runCleanup(
  walletSession: WalletSession,
  browserContext: BrowserContext | null,
  vlog: VLog,
  stageTimes: Record<string, number>,
): Promise<void> {
  // Step 1: Close browser context (all remaining pages).
  // This must happen first to release Playwright resources before the async
  // blockchain calls which may take several seconds.
  if (browserContext) {
    try {
      await closePage(browserContext);
    } catch {
      /* ignore — context may already be closed */
    }
  }

  // Step 2: Token sellback (best-effort).
  // Swap acquired SPL tokens back to SOL via Jupiter before session ends.
  // If sellback fails, the tokens are lost (bounded by swap amounts, ~0.005 SOL each).
  // Wrapped in withTiming with 15s timeout so sellback doesn't block reclaim.
  // Logs go to vlog.log() only (server-side) — per locked decision, cleanup is silent.
  const sellbackStart = performance.now();
  try {
    const { sellBackTokens } = await import('./wallet/wallet-swap');
    await withTiming('token_sellback', async () => sellBackTokens(walletSession), {
      sendLog: (msg) => vlog.log(msg),
      label: 'Tokens sold back',
      timeoutMs: 15_000,
    });
    vlog.log(`[Cleanup] Token sellback completed`);
  } catch (err: any) {
    // Non-fatal: if sellback fails entirely (or times out), proceed with reclaim.
    console.error(`[Cleanup] Token sellback failed: ${err.message}`);
  }
  stageTimes['token_sellback'] = Math.round(performance.now() - sellbackStart);

  // Step 3: SOL reclaim with SINGLE retry (locked decision: "retries once on failure").
  // Transfer remaining SOL from the ephemeral session wallet back to the funder.
  // First attempt: standard reclaim with 15s timeout.
  // On failure: ONE retry with same 15s timeout.
  // On second failure: log the error — the recovery file entry persists as a safety net.
  // recoverOrphanedWallets() runs on startup and handles orphaned wallets automatically.
  const reclaimStart = performance.now();
  let reclaimSucceeded = false;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const { reclaimSessionWallet } = await import('./wallet');
      await withTiming('reclaim', async () => reclaimSessionWallet(walletSession), {
        sendLog: (msg) => vlog.log(msg),
        label: 'SOL reclaimed',
        timeoutMs: 15_000,
      });
      vlog.log(`[Cleanup] SOL reclaimed from ${walletSession.sessionAddress} (attempt ${attempt})`);

      // Remove from recovery file — successful reclaim means this wallet
      // is no longer orphaned and doesn't need crash recovery.
      removeSession(walletSession.sessionAddress);
      reclaimSucceeded = true;
      break; // Success — no retry needed
    } catch (err: any) {
      if (attempt === 1) {
        // First failure — retry once per locked decision
        console.error(`[Cleanup] Reclaim attempt 1 failed: ${err.message} — retrying once`);
      } else {
        // Second failure — give up. Recovery file entry stays for startup recovery.
        console.error(`[Cleanup] Reclaim failed — wallet orphaned: ${walletSession.sessionAddress}: ${err.message}`);
      }
    }
  }
  if (!reclaimSucceeded) {
    console.error(
      `[Cleanup] ORPHANED WALLET: ${walletSession.sessionAddress} — ` +
        `will be recovered on next startup via recoverOrphanedWallets()`,
    );
  }
  stageTimes['reclaim'] = Math.round(performance.now() - reclaimStart);

  // Step 4: Keypair zeroing — ALWAYS attempt, even if reclaim failed.
  // This zeros the raw private key bytes in memory to limit exposure time.
  // discardKeypair never throws (handles errors internally).
  await discardKeypair(walletSession);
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
// @param tokenAddress — Optional Solana mint address of the token being scanned.
//   Passed to walletContext.scannedTokenAddress so swap_tokens can default to
//   the scanned token and get_wallet_balance can highlight it. When omitted (e.g.,
//   standalone browser verification without a token scan), scannedTokenAddress is null.
// @param onProgress — Optional progress callback. Called each time a claim finishes
//   in the concurrent pool so the BullMQ processor can update job.progress().
// @param jobId — Optional BullMQ job ID for log correlation. When provided, every
//   log line is prefixed with [job:<id>] so concurrent jobs are distinguishable.
export async function verifyClaims(
  claims: ExtractedClaim[],
  websiteUrl: string,
  learningService: LearningService,
  tokenAddress?: string,
  onProgress?: ProgressFn,
  jobId?: string,
): Promise<VerificationResult> {
  const startTime = Date.now();
  const runId = randomId();
  const vlog = new VerifyLogger(websiteUrl, runId, jobId);

  const metrics = MetricsRecorder.getInstance();
  const costGovernor = new CostGovernor();

  // Cross-claim discovery bus — allows parallel claims to share budget blocks.
  // When C1 discovers an action is too expensive, C2/C3 can see that discovery
  // and immediately declare budget-limited if they depend on the same action.
  const sharedDiscovery = new SharedDiscovery();

  // Track how many claims have finished so onProgress reports cumulative count.
  // Incremented inside the concurrent pool as each claim completes.
  let claimsCompleted = 0;

  vlog.log(`Run ID: ${runId}`);
  const transcriptPath = vlog.getTranscriptPath();
  if (transcriptPath) {
    vlog.log(`Full session transcript path: ${transcriptPath}`);
  }
  vlog.log(`Claims to verify (${claims.length}):`);
  claims.forEach((c, i) => vlog.log(`  [${i}] "${c.claim}" — pass: "${c.passCondition}"`));
  const initialClaimTypesByIndex = claims.map((claim) => classifyClaimTypes(claim));
  const finalClaimTypesByIndex = initialClaimTypesByIndex.map((types) => [...types]);
  initialClaimTypesByIndex.forEach((types, i) => vlog.log(`  [${i}] lanes: ${types.join(', ')}`));
  vlog.logStructured({ runId, stage: 'run_start', websiteUrl, claimCount: claims.length });

  // Aggregate results — pre-allocate to maintain original claim order
  const results: ClaimVerdict[] = new Array(claims.length);
  const reasonCodesByIndex: ClaimReasonCode[] = new Array(claims.length).fill('SYSTEM_ERROR');
  const evidenceByIndex: EvidenceArtifact[][] = claims.map(() => []);
  const durationMsByIndex: number[] = new Array(claims.length).fill(0);
  // Pool results for post-pool processing (learning saves, cost aggregation)
  let poolResults: PoolResult<SingleClaimResult>[] = [];

  // Drain detection state (Phase 8) — set after pool results if any claim detected a drain.
  // Declared at this scope so the finally block and return statement can access them.
  let isDrainer = false;
  let verificationDrainReport: DrainReport | undefined;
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

  // ---- Pipeline stage timing accumulator (Phase 10 instrumentation) ----
  // Each withTiming() call logs its own duration to console, but this record collects
  // all stage durations so we can print a single-line pipeline summary at the end.
  // Format: "[Timing] pipeline_summary: preflight: 3.1s | wallet_funding: 1.2s | ..."
  const stageTimes: Record<string, number> = {};

  // ---- Funding mode tracker (Phase 12 conditional funding) ----
  // Tracks how the wallet was funded for this scan run:
  //   'upfront'  — at least one claim had wallet-transact lanes, so we funded before investigation
  //   'skipped'  — all claims are connect-only, no funding needed (saves 2-5s)
  //   'on-demand' — funding was skipped initially but a tool handler discovered it was needed mid-scan
  // Included in the pipeline_summary log line for observability.
  let fundingMode: 'upfront' | 'skipped' | 'on-demand' = 'skipped';

  // Load learnings from DynamoDB (read-only during parallel execution — saves happen after)
  const learnings = await learningService.findAll();
  vlog.log(`Loaded ${learnings.length} learnings from past runs`);

  // Browser management — context-level (pages created per-claim)
  let browserContext: BrowserContext | null = null;
  let scheduler: LLMScheduler | null = null;

  // ---- Langfuse tracing (opt-in debugging) ----
  // Creates a root trace for this verification run. Each claim, investigator step,
  // LLM call, and tool execution will appear as nested spans in the Langfuse UI.
  // Returns null when LANGFUSE_SECRET_KEY is not set — all tracing becomes no-ops.
  const tracer = VerifyTracer.create(websiteUrl, runId, claims.length);
  if (tracer) vlog.log(`[Langfuse] Trace started: ${tracer.getTraceUrl()}`);

  // Wallet management — one ephemeral wallet per verifyClaims() call.
  // Generated and funded at the start, reclaimed in fire-and-forget runCleanup().
  // null = wallet not created (either not configured or funding failed).
  let walletSession: WalletSession | null = null;
  // Balance snapshot taken right after wallet funding — the clean starting point
  // for drain detection. null when wallet is not funded or snapshot failed.
  let initialSnapshot: BalanceSnapshot | null = null;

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
        walletAvailable: false, // No wallet created for invalid URL
      };
    }

    // ---- Launch browser context (no page yet) ----
    // Pages are created per-claim via context.newPage(). The shared context
    // means cookies/localStorage are shared — important for future wallet login.
    console.log(`[Verify-v3] Starting verification for ${websiteUrl} with ${claims.length} claims`);
    // Replace ad-hoc Date.now() timing with withTiming for consistent instrumentation.
    // Console logs: "[Timing] browser_context: 320ms" | No label (internal-only stage).
    browserContext = await withTiming('browser_context', async () => getContext());
    // Register context-level resource blocking BEFORE any pages are created.
    // This ensures both the preflight page and all claim pages automatically
    // inherit the blocking rules (fonts, media, analytics scripts).
    await setupRouteBlocking(browserContext);
    vlog.log(`Browser context ready (resource blocking active)`);

    // ============================================
    // PARALLEL SETUP: Wallet funding + Preflight (PARA-01)
    // ============================================
    // Wallet funding and browser preflight are INDEPENDENT operations — neither
    // depends on the other's result. Running them concurrently via Promise.allSettled
    // means total setup time = max(wallet, preflight), NOT wallet + preflight.
    //
    // WHY Promise.allSettled (not Promise.all)?
    // - Wallet failure is GRACEFUL — scan continues without wallet (degraded mode)
    // - Preflight failure is FATAL — scan cannot proceed without site analysis
    // - Promise.all would abort BOTH if either rejects. allSettled lets us inspect
    //   each result independently: wallet rejection → degrade, preflight rejection → throw.
    //
    // Timing: the parallel setup block bookends capture the TOTAL wall-clock time
    // for both branches running concurrently. Individual branch durations are
    // captured inside each branch via withTiming.

    // ---- Conditional funding decision (Phase 12) ----
    // Analyze claim sub-lanes to decide whether upfront funding is needed.
    // If ALL claims are connect-only (wallet-connect but NOT wallet-transact),
    // we skip the funding round-trip entirely and save 2-5 seconds. The wallet
    // mock is still injected with an unfunded session (connect() works, signAndSend fails).
    // If at least one claim has wallet-transact, we fund upfront (existing behavior).
    const needsUpfrontFunding =
      WALLET_ENABLED && initialClaimTypesByIndex.some((lanes) => lanes.includes('wallet-transact'));

    // Track which branch finishes first so we can show "waiting for..." log messages.
    // When one branch completes before the other, the user sees a log indicating
    // which operation is still in progress — improves perceived responsiveness.
    let walletDone = false;
    let preflightDone = false;

    // Bookend for the total parallel setup duration
    const parallelSetupStart = performance.now();

    // ---- Wallet branch (full funding): fund ephemeral wallet (runs concurrently with preflight) ----
    // Only runs when at least one claim has wallet-transact lanes (needsUpfrontFunding=true).
    // Returns { fundedSession, snapshot } on success, null if wallet not enabled.
    // Rejected promise = funding failed (allSettled captures the rejection reason).
    const walletBranch = async (): Promise<{ fundedSession: WalletSession; snapshot: BalanceSnapshot } | null> => {
      // If wallet infrastructure is not configured, skip immediately.
      // This branch resolves to null — the other branch runs unimpeded.
      if (!WALLET_ENABLED) {
        vlog.log('[Wallet] Wallet infrastructure not configured — skipping');
        walletDone = true;
        return null;
      }

      // Wrap the entire wallet setup pipeline in withTiming('wallet_funding') with a 15s timeout.
      // This covers: generateSessionWallet + persistSession + fundSessionWallet +
      // injectWalletProvider + takeBalanceSnapshot. If the timeout fires, the AbortController
      // triggers and the error propagates as a rejection (allSettled captures it).
      // Console logs: "[Timing] wallet_funding: 1.2s" | vlog: "Wallet funded (1.2s)"
      try {
        const walletResult = await withTiming(
          'wallet_funding',
          async () => {
            // Step 1: Generate a fresh Ed25519 keypair for this scan
            const session = await generateSessionWallet(runId);
            vlog.log(`[Wallet] Session wallet generated: ${session.sessionAddress}`);

            // Step 2: Persist to recovery file BEFORE funding.
            // This way, if the process crashes during or after funding, the next startup
            // will find this entry and reclaim the SOL. We need to export the raw keypair
            // bytes and encode them as base58 for safe JSON storage.
            const funderSigner = await getFunderSigner();

            // Get the 32-byte private key seed from the WalletSession.
            // seedBytes was stored during generateSessionWallet() because @solana/kit's
            // createKeyPairSignerFromBytes() creates CryptoKeys with extractable=false,
            // so we can't re-export the private key later via crypto.subtle.exportKey().
            // The public key bytes are derived from the signer's address via getBase58Encoder().
            const rawPrivateKey = session.seedBytes;
            const rawPublicKeyBuffer = await crypto.subtle.exportKey('raw', session.signer.keyPair.publicKey);
            const rawPublicKey = new Uint8Array(rawPublicKeyBuffer);

            // Combine into the 64-byte format (32 private + 32 public) that Phantom exports.
            // This is the same format expected by createKeyPairFromBytes() during recovery.
            const fullKeypairBytes = new Uint8Array(64);
            fullKeypairBytes.set(rawPrivateKey, 0); // First 32 bytes: private key
            fullKeypairBytes.set(rawPublicKey, 32); // Last 32 bytes: public key

            // Encode the 64-byte keypair as a base58 string for JSON storage.
            // getBase58Decoder().decode(bytes) converts raw bytes to a base58 text string.
            const secretKeyBase58 = getBase58Decoder().decode(fullKeypairBytes);

            // Write the recovery entry to disk (atomic write — crash-safe)
            persistSession({
              sessionAddress: session.sessionAddress,
              funderAddress: funderSigner.address,
              secretKeyBase58,
              createdAt: session.createdAt,
              scanId: runId,
            });

            // Step 3: Fund the session wallet with 0.1 SOL from the funder
            const fundedSession = await fundSessionWallet(session);
            vlog.log(`[Wallet] Session wallet funded: ${fundedSession.sessionAddress}`);

            // Step 4: Inject the Phantom mock provider into the browser context.
            // This calls context.addInitScript() with the assembled script containing:
            //   - The session keypair config (seed + publicKey)
            //   - Vendored tweetnacl for Ed25519 signing
            //   - The PhantomProvider IIFE that installs window.solana
            // The script runs before any page scripts and re-runs on every navigation,
            // so the mock wallet is always available when the Investigator visits sites.
            await injectWalletProvider(browserContext!, fundedSession);
            vlog.log(`[Wallet] Phantom mock injected into browser context`);

            // Take initial balance snapshot immediately after funding — the clean starting point.
            // This is the baseline for drain detection: any unexpected decrease beyond
            // approved transactions + tolerance buffer will trigger a drain alert.
            const snapshot = await takeBalanceSnapshot(fundedSession.sessionAddress);
            vlog.log(
              `[Wallet] Initial balance snapshot: ${Number(snapshot.solLamports)} lamports SOL, ` +
                `${snapshot.tokenBalances.size} token accounts`,
            );

            // Return both the funded session and the snapshot so the caller can assign them
            return { fundedSession, snapshot };
          },
          { sendLog: (msg: string) => vlog.human(msg), label: 'Wallet funded', timeoutMs: 15_000 },
        );

        // Mark wallet branch as done and log "waiting" if preflight is still running.
        // Per-operation timing is visible via the withTiming wrapper above.
        walletDone = true;
        if (!preflightDone) {
          vlog.human(`Wallet funded, waiting for preflight...`);
        }
        return walletResult;
      } catch (err: any) {
        // Mark wallet branch as done even on failure — prevents stale "waiting" messages.
        walletDone = true;
        // Rethrow so allSettled captures the rejection reason.
        // The main code inspects the 'rejected' status to log a warning and degrade.
        throw err;
      }
    };

    // ---- Wallet connect-only branch (Phase 12): generate keypair + inject mock without funding ----
    // Runs when WALLET_ENABLED is true but all claims are connect-only (no wallet-transact).
    // Generates a session keypair and injects the Phantom mock with an UNFUNDED session.
    // The mock responds to connect() calls (returns the public key) but signAndSendTransaction
    // will fail — that's expected since no on-chain claims were detected.
    // This is fast (~100ms) so it runs in the same parallel slot as the full wallet branch.
    const walletConnectOnlyBranch = async (): Promise<{ unfundedSession: WalletSession } | null> => {
      if (!WALLET_ENABLED) {
        vlog.log('[Wallet] Wallet infrastructure not configured — skipping');
        walletDone = true;
        return null;
      }

      try {
        // Step 1: Generate a fresh Ed25519 keypair for this scan
        const session = await generateSessionWallet(runId);
        vlog.log(`[Wallet] Session wallet generated (connect-only): ${session.sessionAddress}`);

        // Step 2: Inject the Phantom mock provider into the browser context.
        // The mock only needs the keypair to respond to connect() calls.
        // No funding, no persistence, no balance snapshot needed.
        await injectWalletProvider(browserContext!, session);
        vlog.log(`[Wallet] Phantom mock injected into browser context (unfunded — connect-only)`);

        // Log the funding skip to the user — this is the key optimization message
        vlog.human('No on-chain claims detected -- skipping wallet funding');

        walletDone = true;
        return { unfundedSession: session };
      } catch (err: any) {
        walletDone = true;
        // Connect-only branch failure is non-fatal — wallet just won't be available.
        vlog.log(`[Wallet] Connect-only setup failed: ${err.message}`);
        throw err;
      }
    };

    // ---- Preflight branch: run site reconnaissance (runs concurrently with wallet) ----
    // Returns the PreflightReport. Rejection = fatal (will be rethrown after allSettled).
    const preflightBranch = async (): Promise<PreflightReport> => {
      // Log section headers for the preflight branch
      vlog.section('PREFLIGHT (hoisted)');
      vlog.humanSection('RUN START');
      vlog.human(`Website: ${parsed.href}`);
      vlog.human(`Claims: ${claims.length}`);
      vlog.human('Preflight started.');

      // Resource blocking is already active at the context level via setupRouteBlocking()
      // registered after getContext() — no per-page route handler needed here.
      const preflightPage = await browserContext!.newPage();

      // Dismiss JS dialogs on the preflight page (alert/confirm/prompt)
      preflightPage.on('dialog', (dialog) => dialog.dismiss().catch(() => {}));

      vlog.log(`Navigating to base URL: ${parsed.href}`);
      await preflightPage.goto(parsed.href, { waitUntil: 'domcontentloaded', timeout: PAGE_LOAD_TIMEOUT });

      // Inject animation freeze CSS for stable preflight screenshots
      await preflightPage.addStyleTag({
        content: `\
*, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }`,
      });
      await preflightPage.waitForTimeout(300);

      // Wrap the preflight analysis in withTiming('preflight') to measure how long
      // page reconnaissance takes (aria snapshot, tech detection, link extraction).
      // Console logs: "[Timing] preflight: 3.1s" | vlog: "Preflight complete (3.1s)"
      const preflightResult = await withTiming(
        'preflight',
        async () => runPreflight(preflightPage, parsed.href, vlog),
        { sendLog: (msg: string) => vlog.human(msg), label: 'Preflight complete' },
      );

      vlog.human(
        `Preflight summary: cloudflare=${preflightResult.cloudflare}, ` +
          `links=${preflightResult.navLinks.length}, endpoints=${preflightResult.knownEndpoints.length}`,
      );

      // Close the preflight page — no longer needed. Claim pages navigate independently.
      await preflightPage.close();
      vlog.log('Preflight page closed — claim pages will navigate independently');

      // Mark preflight branch as done and log "waiting" if wallet is still running.
      preflightDone = true;
      if (!walletDone) {
        vlog.human(`Preflight complete, waiting for wallet funding...`);
      }
      return preflightResult;
    };

    // ---- Execute wallet + preflight branches concurrently ----
    // Promise.allSettled waits for BOTH to finish, regardless of rejections.
    // This is the core of PARA-01 — setup time = max(wallet, preflight).
    //
    // Phase 12 conditional funding: choose which wallet branch to run based on
    // needsUpfrontFunding. If true, run the full walletBranch (generate + fund + inject).
    // If false but WALLET_ENABLED, run walletConnectOnlyBranch (generate + inject, no funding).
    // If WALLET_ENABLED is false, walletBranch() returns null immediately.
    const walletBranchToRun = needsUpfrontFunding ? walletBranch() : walletConnectOnlyBranch();
    const [walletSettled, preflightSettled] = await Promise.allSettled([walletBranchToRun, preflightBranch()]);

    // Capture total parallel setup duration (both branches combined wall-clock time)
    stageTimes['parallel_setup'] = Math.round(performance.now() - parallelSetupStart);

    // ---- Process wallet result ----
    // The wallet branch result type depends on which branch was run:
    // - walletBranch: fulfilled + non-null = { fundedSession, snapshot } → upfront funding
    // - walletConnectOnlyBranch: fulfilled + non-null = { unfundedSession } → connect-only
    // - Either branch: fulfilled + null = wallet not enabled → no action needed
    // - Either branch: rejected = setup failed → log warning, degrade
    if (walletSettled.status === 'fulfilled') {
      if (walletSettled.value !== null) {
        if (needsUpfrontFunding) {
          // Full wallet branch succeeded — assign funded session + snapshot
          const fullResult = walletSettled.value as { fundedSession: WalletSession; snapshot: BalanceSnapshot };
          walletSession = fullResult.fundedSession;
          initialSnapshot = fullResult.snapshot;
          fundingMode = 'upfront';
        } else {
          // Connect-only branch succeeded — assign unfunded session (no snapshot, no funding)
          const connectResult = walletSettled.value as { unfundedSession: WalletSession };
          walletSession = connectResult.unfundedSession;
          // fundingMode stays 'skipped' (initialized default)
        }
      }
      // else: wallet not enabled (null return) — walletSession stays null, no warning needed
    } else {
      // Wallet setup failed — proceed without wallet (graceful degradation).
      // Log the failure reason for debugging. The scan continues without
      // wallet-gated verification capabilities.
      const failReason = walletSettled.reason?.message || String(walletSettled.reason);
      if (failReason?.includes('timed out')) {
        vlog.human('Wallet funding timed out \u2014 continuing without on-chain verification');
      }
      vlog.log(
        `[Wallet] ${needsUpfrontFunding ? 'Funding' : 'Connect-only setup'} ` +
          `failed — proceeding without wallet: ${failReason}`,
      );
      vlog.human('Wallet verification unavailable for this scan.');
      walletSession = null;
    }
    // Capture wallet_funding duration from the parallel setup (best-effort —
    // individual withTiming inside the branch already logged its own duration)
    stageTimes['wallet_funding'] = stageTimes['parallel_setup'];

    // ---- Process preflight result ----
    // Preflight failure is FATAL — the scan cannot proceed without site reconnaissance.
    // Rethrow the rejection reason so the top-level catch block handles it.
    if (preflightSettled.status === 'rejected') {
      throw preflightSettled.reason;
    }
    // Preflight succeeded — extract the cached report for all claims to share.
    const cachedPreflight = preflightSettled.value;
    // Capture preflight duration in stageTimes (same as parallel_setup since they ran concurrently)
    stageTimes['preflight'] = stageTimes['parallel_setup'];

    // Build wallet context for tools. null session = tools return "no wallet available".
    // This context is threaded from verifyClaims → verifySingleClaim → runInvestigatorLoop → executeTool.
    // Pass the scanned token's mint address so swap_tokens can default to it when the
    // LLM omits the mint param, and get_wallet_balance can highlight the scanned token.
    // Initialize backendSpentLamports to 0 — tracks cumulative server-side Jupiter swap spending.
    const walletContext: WalletToolContext = {
      session: walletSession,
      scannedTokenAddress: tokenAddress ?? null,
      backendSpentLamports: 0, // Tracks cumulative backend-side Jupiter swap spending
      initialSnapshot, // Balance snapshot taken after funding — used by drain check
    };

    // ---- On-demand funding callback (Phase 12) ----
    // When funding was skipped (connect-only claims), tool handlers may discover
    // mid-scan that on-chain transactions are actually needed (e.g., a dApp requires
    // a swap or signAndSendTransaction after connecting). This callback lets them
    // trigger wallet funding on the fly.
    //
    // Single-execution guard via cached Promise: if two claims both discover they
    // need funding simultaneously, only the first call executes the funding pipeline.
    // The second awaits the same Promise. This prevents double-funding.
    let onDemandFundingPromise: Promise<boolean> | null = null;

    const fundOnDemand = async (callVlog: VLog): Promise<boolean> => {
      // Already funded (upfront or previous on-demand call) — return immediately
      if (walletContext.session?.funded) return true;

      // Single-execution guard: all concurrent callers share one promise
      if (!onDemandFundingPromise) {
        onDemandFundingPromise = (async () => {
          try {
            fundingMode = 'on-demand';
            callVlog.human('On-chain transaction needed -- funding wallet now');

            // The session must exist (generated in connect-only branch) but not be funded.
            // If session is somehow null, on-demand funding cannot proceed.
            if (!walletContext.session) {
              callVlog.human('On-demand funding failed -- no wallet session available');
              console.error('[On-demand funding] No wallet session — cannot fund');
              return false;
            }

            // Persist the session before funding (needed for crash recovery).
            // Export the keypair bytes and encode as base58 for the recovery file.
            const funderSigner = await getFunderSigner();
            const rawPrivateKey = walletContext.session.seedBytes;
            const rawPublicKeyBuffer = await crypto.subtle.exportKey(
              'raw',
              walletContext.session.signer.keyPair.publicKey,
            );
            const rawPublicKey = new Uint8Array(rawPublicKeyBuffer);
            const fullKeypairBytes = new Uint8Array(64);
            fullKeypairBytes.set(rawPrivateKey, 0);
            fullKeypairBytes.set(rawPublicKey, 32);
            const secretKeyBase58 = getBase58Decoder().decode(fullKeypairBytes);

            persistSession({
              sessionAddress: walletContext.session.sessionAddress,
              funderAddress: funderSigner.address,
              secretKeyBase58,
              createdAt: walletContext.session.createdAt,
              scanId: runId,
            });

            // Fund the session wallet (same as upfront funding)
            const fundedSession = await fundSessionWallet(walletContext.session);

            // Update the shared session reference — all claims see this update
            walletContext.session = fundedSession;
            walletSession = fundedSession; // Also update the outer scope for cleanup

            // Take initial balance snapshot (needed for drain detection)
            initialSnapshot = await takeBalanceSnapshot(fundedSession.sessionAddress);
            walletContext.initialSnapshot = initialSnapshot;

            callVlog.human('Wallet funded -- resuming verification');
            return true;
          } catch (err: any) {
            callVlog.human('On-demand wallet funding failed -- continuing without on-chain verification');
            console.error('[On-demand funding] Failed:', err);
            return false;
          }
        })();
      }

      return onDemandFundingPromise;
    };

    // Attach fundOnDemand to wallet context so tool handlers can trigger it.
    // Only available when WALLET_ENABLED is true — otherwise tools correctly
    // report "no wallet available" via the null session check.
    if (WALLET_ENABLED) {
      walletContext.fundOnDemand = fundOnDemand;
    }

    const targetHost = parsed.hostname;

    // ============================================
    // DEGRADED MODE: Skip wallet-dependent claims when funding failed (PARA-01)
    // ============================================
    // When wallet funding was ATTEMPTED but FAILED (WALLET_ENABLED=true, walletSession=null),
    // claims that require ONLY wallet interaction cannot be verified. We mark them as
    // skipped immediately with a clear reason, so they don't enter the claim pool.
    //
    // Three cases:
    // 1. ALL claims are wallet-only → abort scan entirely (no useful work possible)
    // 2. SOME claims are wallet-only → skip those, run the rest in the pool
    // 3. Mixed claims (wallet-connect/wallet-transact + ui) → run in pool without wallet tools
    //
    // "Wallet-only" = claim where ALL lanes are wallet sub-lanes (wallet-connect and/or
    // wallet-transact), with no other lanes like 'ui' or 'api'.
    // "Mixed" = claim with wallet sub-lanes AND other lanes (e.g., ['wallet-transact', 'ui']).
    // Mixed claims still run — the investigator just won't have wallet tools available.
    const walletFundingAttempted = WALLET_ENABLED;
    const walletFundingFailed = walletFundingAttempted && walletSession === null;

    if (walletFundingFailed) {
      // Count how many claims are wallet-only (only wallet sub-lanes, no other lanes)
      const walletOnlyIndices: number[] = [];
      for (let i = 0; i < claims.length; i++) {
        const lanes = initialClaimTypesByIndex[i];
        // A claim is "wallet-only" if every lane is a wallet sub-lane (wallet-connect
        // or wallet-transact) and there are no other lanes like 'ui' or 'api'.
        // This means the claim CANNOT be verified without wallet infrastructure.
        const isWalletOnly =
          lanes.length > 0 && lanes.every((lane) => lane === 'wallet-connect' || lane === 'wallet-transact');
        if (isWalletOnly) {
          walletOnlyIndices.push(i);
        }
      }

      if (walletOnlyIndices.length === claims.length) {
        // ALL claims are wallet-only — abort the scan entirely.
        // There is no useful verification work we can do without a wallet.
        vlog.log('[DEGRADED] All claims require wallet (wallet-connect/wallet-transact only) — aborting scan');
        vlog.human('All claims require on-chain verification. Wallet funding failed — scan cannot proceed.');
        metrics.recordRun('failed');
        return {
          verdicts: claims.map((c) =>
            mapClaimForFlags({
              claim: c.claim,
              status: 'inconclusive' as ClaimStatus,
              evidence: 'This token requires on-chain verification which is currently unavailable. Try again later.',
              reasonCode: 'WALLET_UNAVAILABLE' as ClaimReasonCode,
              confidence: 0.15,
            }),
          ),
          metadata: { stepsUsed: 0, totalTimeMs: Date.now() - startTime, runId },
          walletAvailable: false,
        };
      }

      if (walletOnlyIndices.length > 0) {
        // SOME claims are wallet-only — mark them as skipped immediately.
        // These claims will NOT be sent to the claim pool.
        vlog.log(`[DEGRADED] Skipping ${walletOnlyIndices.length} wallet-only claims due to funding failure`);
        for (const idx of walletOnlyIndices) {
          results[idx] = {
            claim: claims[idx].claim,
            status: 'inconclusive' as ClaimStatus,
            evidence: 'Swap verification skipped \u2014 wallet funding unavailable',
            reasonCode: 'WALLET_UNAVAILABLE' as ClaimReasonCode,
            confidence: 0.15,
          };
          reasonCodesByIndex[idx] = 'WALLET_UNAVAILABLE' as ClaimReasonCode;
          evidenceByIndex[idx] = [];
          vlog.human(`Claim ${idx + 1} skipped: wallet verification unavailable`);
        }
      }

      // Log how many mixed claims (wallet sub-lanes + other lanes) will run without wallet tools.
      // A "mixed" claim has at least one wallet sub-lane AND at least one non-wallet lane.
      const mixedWalletCount = initialClaimTypesByIndex.filter(
        (lanes) =>
          lanes.some((l) => l === 'wallet-connect' || l === 'wallet-transact') &&
          lanes.some((l) => l !== 'wallet-connect' && l !== 'wallet-transact'),
      ).length;
      if (mixedWalletCount > 0) {
        vlog.log(
          `[DEGRADED] ${mixedWalletCount} mixed claims will run without wallet tools ` +
            '(partial verification via non-wallet lanes)',
        );
      }
    }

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
        walletAvailable: false, // No wallet verification when Cloudflare blocks access
      };
    }

    // Adapter selection happens per-claim inside the pool loop below.
    // Each claim gets its own adapter (or none) based on claim text + pass condition.

    // ---- Create LLM scheduler for this run ----
    // All claim pipelines share this scheduler. It controls how many API calls
    // are in-flight simultaneously and enforces spacing to avoid rate limits.
    scheduler = createScheduler();

    // ---- Run claims in parallel via pool ----
    // Each claim gets its own browser page, monitors, and isolated state.
    // Launch all claims immediately and let the shared LLM scheduler enforce
    // API throughput (max_inflight + spacing). This avoids late-start claims.
    //
    // In degraded mode (wallet funding failed), some claims may have been pre-resolved
    // as "skipped" above. We filter those out so only actionable claims enter the pool.
    // The pool results are mapped back to the original claim indices after execution.

    // Build the list of claim indices that need pool execution.
    // Claims already resolved (e.g., wallet-only skipped in degraded mode) are excluded.
    const poolClaimIndices: number[] = [];
    for (let i = 0; i < claims.length; i++) {
      // If results[i] is already set, this claim was pre-resolved (degraded mode skip)
      if (!results[i]) {
        poolClaimIndices.push(i);
      }
    }

    const poolClaimCount = poolClaimIndices.length;
    const claimConcurrency = Math.max(1, Math.min(poolClaimCount, MAX_CLAIM_CONCURRENCY));
    // The pool controls concurrency with
    // staggered launches to avoid simultaneous page loads.
    vlog.section('PARALLEL CLAIM EXECUTION');
    vlog.humanSection('PARALLEL CLAIM EXECUTION');
    if (poolClaimCount < claims.length) {
      vlog.human(
        `Claims entering pool: ${poolClaimCount}/${claims.length} (${claims.length - poolClaimCount} pre-resolved)`,
      );
    }
    vlog.human(`Claim concurrency: ${claimConcurrency}`);
    vlog.human(`Claim stagger: ${CLAIM_STAGGER_MS}ms`);
    if (claimConcurrency < poolClaimCount) {
      vlog.log(`[PARALLEL_CLAIM_CAP] capping claim concurrency to ${claimConcurrency} for ${poolClaimCount} claims`);
    }
    vlog.log(`\
Launching ${poolClaimCount} claims in parallel (concurrency=${claimConcurrency}, stagger=${CLAIM_STAGGER_MS}ms)`);

    // Track investigation pool duration for pipeline summary
    const investigationStart = performance.now();
    poolResults = await runClaimPool(
      poolClaimIndices.map((originalIndex) => async () => {
        // Map back to the original claim and its index for logging and type lookup
        const claim = claims[originalIndex];
        const i = originalIndex;
        // Create a per-claim logger that auto-prefixes all log/section calls
        // with [C1], [C2], etc. This makes interleaved parallel logs readable.
        const cvlog = new ClaimLogger(vlog, i);
        cvlog.section(`CLAIM ${i + 1}/${claims.length}: "${claim.claim}"`);

        // Create a fresh page + monitors for this claim
        const { page: claimPage, monitors: claimMonitors } = await setupClaimPage(browserContext!, targetHost, cvlog);

        try {
          const claimTypes = initialClaimTypesByIndex[i];

          // Per-claim adapter selection: match based on claim text + pass condition
          const claimAdapter = pickAdapterForClaim(claim);
          if (claimAdapter) {
            cvlog.log(`[ADAPTER] selected "${claimAdapter.id}" (confidence=${claimAdapter.confidence.toFixed(2)})`);
          } else {
            cvlog.log('[ADAPTER] no adapter matched this claim');
          }

          const adapterHints = claimAdapter ? claimAdapter.claimHints(claim) : [];
          const adapterDirectiveValue = claimAdapter?.investigatorDirective(claim) ?? null;
          const adapterRequiredProofValue = claimAdapter?.requiredProofArtifacts(claim) ?? null;

          // Each claim navigates to the base URL independently on its own page.
          // No same-site reuse optimization (each page starts fresh) — acceptable
          // tradeoff since parallelism saves 100s+ vs the ~3s navigation cost.
          // The ClaimLogger flows through to all downstream functions (investigator,
          // judge, agents) so every log line gets the [CN] prefix automatically.
          //
          // Wrap each claim's investigation in withTiming('investigation') to measure
          // per-claim investigation duration. Console: "[Timing] investigation: 45.3s"
          // vlog: "Claim N investigated (45.3s)" via the per-claim logger.
          const claimResult = await withTiming(
            'investigation',
            async () =>
              verifySingleClaim(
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
                  adapterDirective: adapterDirectiveValue,
                  adapterRequiredProof: adapterRequiredProofValue,
                  tracer, // Langfuse tracer — null when tracing is disabled
                  claimIndex: i, // 0-based claim index for Langfuse span naming
                  sharedDiscovery, // Cross-claim budget block bus
                },
                walletContext, // Thread wallet context so executeTool can access wallet tools
              ),
            { sendLog: (msg) => cvlog.human(msg), label: `Claim ${i + 1} investigated` },
          );

          cvlog.log(
            `Result: ${claimResult.result.status} — ${claimResult.result.evidence?.slice(0, 150) ?? '(no evidence)'}`,
          );

          return claimResult;
        } finally {
          // Report progress as each claim finishes inside the pool (real-time).
          // In finally so it fires for both success and error (thrown → pool catches as { ok: false }).
          claimsCompleted++;
          onProgress?.(claimsCompleted, claims.length);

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
    // Capture total investigation pool duration (all parallel claims combined wall-clock time)
    stageTimes['investigation'] = Math.round(performance.now() - investigationStart);

    // ---- Process pool results ----
    // Pool results are in pool order (matching poolClaimIndices), NOT original claim order.
    // We use poolClaimIndices[j] to map each pool result back to its original claim index.
    // Claims pre-resolved in degraded mode (wallet-only skips) already have results[i] set.
    // Learning saves happen sequentially here to avoid file write race conditions.
    for (let j = 0; j < poolResults.length; j++) {
      const poolResult = poolResults[j];
      // Map pool result index back to the original claim index
      const i = poolClaimIndices[j];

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
            ? 'The website went offline while Qualty was testing this feature.'
            : 'Something went wrong while testing this feature.',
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

      // Update learning scores for used learnings
      const success = claimResult.result.status === 'verified';
      for (const learningId of claimResult.usedLearningIds) {
        await learningService.updateScore(learningId, success);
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

        const newLearning: Learning = {
          id: randomId(),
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

        await learningService.save(newLearning);
        vlog.log(`Saved new learning: "${newLearning.site_pattern}"`);
      }
    }

    // ---- Check for drain report from per-claim results (Phase 8) ----
    // Each claim's investigator loop returns its own drainReport if a drain was detected.
    // Check all pool results — first drain report wins (they should all be the same wallet).
    for (let i = 0; i < poolResults.length; i++) {
      const pr = poolResults[i];
      if (pr.ok && pr.value.drainReport) {
        isDrainer = true;
        verificationDrainReport = pr.value.drainReport;
        break; // First drain report is sufficient — all come from the same wallet
      }
    }

    if (isDrainer && verificationDrainReport) {
      vlog.log(`[DRAIN] Drain detected! Report: ${JSON.stringify(verificationDrainReport)}`);
      vlog.human('WARNING: This site drained the investigation wallet!');

      // Per locked decision: confirmed drain = automatic LARP verdict for ALL claims.
      // Draining is definitive evidence — no Judge deliberation needed.
      for (let i = 0; i < claims.length; i++) {
        results[i] = {
          claim: claims[i].claim,
          status: 'larp' as ClaimStatus,
          evidence:
            `Wallet drained: ${(verificationDrainReport.amountDrainedLamports / 1_000_000_000).toFixed(6)} ` +
            `SOL unauthorized outflow detected. This site is a confirmed drainer.`,
          reasonCode: 'NEGATIVE_PROOF',
          confidence: 0.99,
        };
      }
    }

    // ---- Collect SIWS phishing evidence (Phase 8) ----
    // Read wallet evidence from the browser and check for SIWS domain mismatches.
    // This runs regardless of drain detection — phishing signals are useful evidence.
    if (walletSession?.funded && browserContext) {
      try {
        // Get any open page from the context to read evidence
        const pages = browserContext.pages();
        if (pages.length > 0) {
          const siwsSignals = await collectSiwsPhishingEvidence(pages[0]);
          if (siwsSignals.length > 0) {
            vlog.log(`[SIWS] Phishing signals detected: ${siwsSignals.length}`);
            for (const signal of siwsSignals) {
              vlog.log(`[SIWS] Domain mismatch: SIWS claims "${signal.siwsDomain}" but page is "${signal.pageDomain}"`);
              vlog.human(
                `SIWS phishing signal: site "${signal.pageDomain}" requested sign-in as "${signal.siwsDomain}"`,
              );
            }
          }
        }
      } catch (err: any) {
        // SIWS collection failure is non-fatal
        vlog.log(`[SIWS] Evidence collection failed: ${err.message}`);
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
            ? "The website couldn't be reached."
            : 'Something went wrong while testing this feature.',
          reasonCode: reason,
          confidence: hardUnreachable ? 0.65 : 0.1,
        };
        reasonCodesByIndex[i] = reason;
        evidenceByIndex[i] = [];
      }
    }
  } finally {
    // ---- Minimal finally block: non-wallet browser context cleanup only ----
    // Funded wallet cleanup (sellback + reclaim + discard) is handled by the
    // fire-and-forget runCleanup() call below the try/catch, AFTER the result
    // is assembled. This ensures the result reaches the caller immediately.
    //
    // The finally block ONLY handles the error path where no funded wallet exists
    // (or the wallet branch hasn't been reached yet). In those cases, we just
    // close the browser context to release Playwright resources.
    if (!walletSession?.funded && browserContext) {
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

  // ---- Pipeline timing summary (Phase 10 instrumentation) ----
  // Print a single-line summary of all tracked stage durations for quick grep-ability.
  // Only includes stages that actually ran (e.g., wallet_funding only if WALLET_ENABLED).
  // Format: "[Timing] pipeline_summary: preflight: 3.1s | wallet_funding: 1.2s | ..."
  if (Object.keys(stageTimes).length > 0) {
    const summaryParts = Object.entries(stageTimes).map(([name, ms]) => {
      const formatted = ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
      return `${name}: ${formatted}`;
    });
    console.log(`[Timing] pipeline_summary: fundingMode=${fundingMode} | ${summaryParts.join(' | ')}`);
  }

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
  metrics.observeLlmCalls(totalSonnetCalls + totalOpusCalls, results.length);
  metrics.observeCost(totalCost);
  const runStatus = results.some((r) => r.status === 'inconclusive') ? 'partial_error' : 'completed';
  metrics.recordRun(runStatus);
  vlog.logStructured({
    runId,
    stage: 'run_end',
    runStatus,
    totalSteps,
    totalMs,
    totalCost,
    claimCount: results.length,
  });
  vlog.flush();

  // ---- End Langfuse trace with final results ----
  if (tracer) {
    tracer.endTrace({
      totalSteps,
      totalTimeMs: totalMs,
      claimCount: results.length,
      results: results.map((r) => ({
        claim: r.claim,
        status: r.status,
        reasonCode: r.reasonCode,
        confidence: r.confidence,
      })),
      totalCostUsd: totalCost,
    });
    // Flush buffered trace events to Langfuse (non-blocking — fire and forget)
    getLangfuse()
      ?.flushAsync()
      .catch(() => {});
  }

  console.log(
    `[Verify-v3] Done: ${totalSteps} steps, ${totalMs}ms, ${results.length} claims (parallel), ` +
      `Sonnet: ${totalSonnetCalls} calls $${sonnetCost.toFixed(4)}, ` +
      `Opus: ${totalOpusCalls} calls $${totalOpusCost.toFixed(4)} ` +
      `(unlock=${totalOpusUnlockCalls} fallback=${totalOpusFallbackCalls} advisor=${totalOpusAdvisorCalls}), ` +
      `Total: $${totalCost.toFixed(4)}`,
  );

  // ---- Fire-and-forget cleanup (PARA-02) ----
  // Return the result to the caller IMMEDIATELY. Cleanup (sellback + reclaim + discard)
  // runs in the background after the return — the BullMQ worker gets the result
  // while cleanup continues asynchronously.
  //
  // The `void` prefix signals intentional fire-and-forget to TypeScript and linters.
  // The `.catch()` ensures no unhandled rejection warnings appear in the console.
  //
  // Per locked decision: cleanup is fully silent to users — failures logged
  // server-side only via console.error. Never surfaced to the frontend.
  if (walletSession?.funded) {
    // Capture browserContext reference before nullifying — runCleanup needs it
    // to close remaining pages. We null the outer variable so the finally block
    // doesn't also attempt to close it (preventing double-close).
    const ctxForCleanup = browserContext;
    browserContext = null; // Prevent finally block from closing (it checks `!walletSession?.funded`)
    void runCleanup(walletSession, ctxForCleanup, vlog, stageTimes).catch((err) => {
      console.error('[Cleanup] Unhandled cleanup error:', err);
    });
  } else if (browserContext) {
    // No wallet to clean up — just close browser context in background.
    // This handles the happy path where wallet was not enabled.
    void closePage(browserContext).catch(() => {});
    browserContext = null; // Prevent finally block from double-closing
  }

  return {
    verdicts: results.map((result) => mapClaimForFlags(result)),
    metadata: {
      stepsUsed: totalSteps,
      totalTimeMs: totalMs,
      apiCost: totalCost,
      llmCalls: totalSonnetCalls + totalOpusCalls,
      runId,
    },
    // Report whether a funded wallet was available for this verification run.
    // true = wallet was generated, funded, and available during the scan.
    // false = wallet infrastructure not configured, or funding failed.
    walletAvailable: walletSession?.funded ?? false,
    // Phase 8 drain detection: whether the site drained the investigation wallet.
    // When true, all claims were overridden to LARP with drainer evidence.
    isDrainer,
    drainReport: verificationDrainReport,
  };
}
