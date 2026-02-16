// ============================================
// orchestrator.ts — verifySingleClaim + main verifyClaims export
// ============================================
// Orchestrates the full verification pipeline for all claims.
// Each claim gets its own isolated investigation with the full
// Preflight → Strategist → Investigator → Judge pipeline.

// Anthropic SDK types (for message building)
import Anthropic from '@anthropic-ai/sdk';

// Playwright types
import { Page, BrowserContext } from 'playwright';

// Our Playwright browser management (lazy singleton)
import { getPage, closePage } from '../browser';

// Config constants
import {
  BASE_STEPS,
  JUDGE_RETRY_STEPS,
  OPUS_BONUS_STEPS,
  CLAIM_TIMEOUT,
  MIN_CLAIM_TIMEOUT,
  TOTAL_TIMEOUT,
  PAGE_LOAD_TIMEOUT,
  SONNET_INPUT_COST,
  SONNET_OUTPUT_COST,
  OPUS_INPUT_COST,
  OPUS_OUTPUT_COST,
  SKIP_STRATEGIST,
} from './config';

// Internal types — includes activation helpers for the learning save gate
import {
  EvidenceArtifact,
  OpusResponse,
  SingleClaimResult,
  Learning,
  ClaimStatus,
  ClaimVerification,
  VerificationResult,
  VerifyClaim,
  PreflightReport,
  analyzeInteractivity,
} from './types';

// Logger
import { VerifyLogger } from './logger';

// Learning system
import { loadLearnings, saveLearning, findRelevantLearnings, updateLearningScore, randomId } from './learnings';

// Preflight
import { runPreflight } from './preflight';

// Agent calls — isOutputExpected checks if claim.verify mentions output artifacts
import { callStrategist, callJudge, callOpusAdvisor, isOutputExpected } from './agents';

// Investigator loop
import { runInvestigatorLoop } from './investigator';

// Utils
import { takeScreenshot } from './utils/screenshot';
import { extractDOM } from './utils/domSummary';
import { ensureHttps } from './utils/safeUrl';

// Ambient page monitors — passive console error + network request tracking.
// Attached once at page creation, collect signals throughout the investigation.
// No LLM calls, no latency — just background listeners.
import { ConsoleMonitor, NetworkMonitor, PageMonitors } from './utils/pageMonitors';

// ============================================
// verifySingleClaim — full orchestration for one claim
// ============================================
// Runs the complete Preflight → Strategist → Investigator → Judge pipeline
// for a single claim, with optional Opus escalation and learning updates.
async function verifySingleClaim(
  page: Page,
  context: BrowserContext,
  claim: VerifyClaim,
  baseUrl: string,
  learnings: Learning[],
  vlog: VerifyLogger,
  cachedPreflight?: PreflightReport, // Hoisted preflight from verifyClaims — skip re-running if provided
  claimTimeout: number = CLAIM_TIMEOUT, // Dynamic time budget for this claim (defaults to global CLAIM_TIMEOUT)
  monitors?: PageMonitors, // Ambient console + network monitors (attached in verifyClaims)
): Promise<SingleClaimResult> {
  const claimStartTime = Date.now();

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

  // Opus state
  let opusUsed = false;
  let opusResponse: OpusResponse | null = null;
  let usedLearningIds: string[] = [];

  // Determine if this claim expects an observable output artifact (Copy URL, generate, export, etc.).
  // Used by the Judge override logic — "verified" requires real_output_observed when true.
  const outputExpected = isOutputExpected(claim.verify);

  // Auth gate state — set by the Investigator when it hits a login/wallet/paywall wall.
  // Passed to the Judge for the deterministic override (no "verified" without auth bypass).
  let authBlocked = false;
  let authType: string | null = null;

  try {
    // ---- 1. Navigate to base URL (with same-site reuse) ----
    vlog.section(`CLAIM: "${claim.claim}"`);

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

    // Freeze animations for stable screenshots (only if not already injected by verifyClaims)
    if (!cachedPreflight) {
      await page.addStyleTag({
        content:
          '*, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }',
      });
      await page.waitForTimeout(300);
    }

    // ---- 2. Preflight analysis ----
    // Use cached preflight from verifyClaims() if available (same site, already ran once).
    // Only run fresh preflight for the first claim or standalone calls.
    const preflight = cachedPreflight ?? (await runPreflight(page, baseUrl, vlog));

    // If Cloudflare blocks access, return inconclusive immediately
    if (preflight.cloudflare) {
      return {
        result: {
          claim: claim.claim,
          status: 'inconclusive' as ClaimStatus,
          evidence: 'Website behind Cloudflare protection — could not access',
        },
        opusUsed: false,
        evidence: [],
        sonnetInputTokens: 0,
        sonnetOutputTokens: 0,
        sonnetCalls: 0,
        opusUnlockInputTokens: 0,
        opusUnlockOutputTokens: 0,
        opusUnlockCalls: 0,
        opusFallbackInputTokens: 0,
        opusFallbackOutputTokens: 0,
        opusFallbackCalls: 0,
        opusAdvisorInputTokens: 0,
        opusAdvisorOutputTokens: 0,
        opusAdvisorCalls: 0,
        usedLearningIds: [],
        authBlocked: false,
        authType: undefined,
      };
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
    vlog.log(
      `Aria snapshot: ${snapshotChars} chars, ${snapshotLines} lines, ${initialSnapshot.refs.size} interactive refs, hash=${initialSnapshot.hash}${isTruncated ? ' (TRUNCATED)' : ''}${isUnavailable ? ' (UNAVAILABLE)' : ''}`,
    );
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
    // If the page has zero inputs, zero API endpoints, and zero tech framework,
    // it's static HTML with nothing to investigate. Skip the Investigator entirely
    // and go straight to Judge with negative evidence. Saves ~$0.11 + 25 seconds.
    // Hoist strategy + investigatorResult declarations so they're accessible
    // in the retry path below. In the stale UI path they stay at defaults.
    let strategy: string = '';
    let investigatorResult: Awaited<ReturnType<typeof runInvestigatorLoop>> | null = null;

    const initialInteractivity = analyzeInteractivity(initialSnapshot.refs);
    const isStaleUI =
      initialInteractivity.inputCount === 0 &&
      preflight.knownEndpoints.length === 0 &&
      preflight.techSignals.length === 0;

    if (isStaleUI) {
      // No inputs to fill, no API endpoints, no JS framework → static HTML page.
      // No point running the Investigator — it would just scroll around reading text.
      vlog.section('STALE UI SHORT-CIRCUIT');
      vlog.log(
        `Skipping Investigator — inputs=${initialInteractivity.inputCount} ` +
          `endpoints=${preflight.knownEndpoints.length} tech=${preflight.techSignals.length}`,
      );

      // Inject strong negative evidence — deterministic, no LLM needed
      evidence.push({
        type: 'negative',
        stage: 'negative',
        claim_fragment: claim.claim,
        location: page.url(),
        payload:
          'Stale UI detected: zero input fields, zero API endpoints, ' +
          'no JavaScript framework. Page displays only static/hardcoded content ' +
          'with no way to fill inputs, trigger actions, or connect to a backend.',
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

        strategy = `PREFLIGHT REPORT:\n${preflightText}\n\nLEARNINGS:\n${learningsText}`;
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
        );
        sonnetInputTokens += strategistResult.inputTokens;
        sonnetOutputTokens += strategistResult.outputTokens;
        sonnetCalls++;
        strategy = strategistResult.strategy;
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
        claimStartTime,
        [],
        vlog,
        claimTimeout,
        monitors,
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

      // Capture auth gate state from the Investigator — passed to Judge for override logic
      if (investigatorResult.authBlocked) {
        authBlocked = true;
        authType = investigatorResult.authType;
      }

      // ---- 7. Handle Opus escalation if requested ----
      if (investigatorResult.guidanceRequested) {
        opusUsed = true;
        const opusResult = await callOpusAdvisor(
          claim,
          evidence,
          investigatorResult.guidanceTried,
          investigatorResult.guidanceStuckReason,
          page.url(),
          vlog,
        );
        opusAdvisorInputTokens += opusResult.inputTokens;
        opusAdvisorOutputTokens += opusResult.outputTokens;
        opusAdvisorCalls++;
        opusResponse = opusResult.response;

        // If Opus recommends a verdict, we'll pass it to the Judge (advisory only)
        // If Opus has a strategy, give the Investigator more steps with guidance
        if (opusResponse.strategy && !opusResponse.verdict_recommendation) {
          vlog.section('INVESTIGATOR (post-Opus guidance)');
          // Inject Opus guidance into the conversation
          const guidanceMessage: Anthropic.Messages.MessageParam = {
            role: 'user',
            content: `EXPERT GUIDANCE: ${opusResponse.strategy}\n\nSuggested steps:\n${opusResponse.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\nContinue your investigation following this guidance.`,
          };
          const extendedMessages = [...investigatorResult.messages, guidanceMessage];

          const postOpusResult = await runInvestigatorLoop(
            page,
            context,
            claim,
            strategy,
            evidence,
            OPUS_BONUS_STEPS,
            claimStartTime,
            extendedMessages,
            vlog,
            claimTimeout,
            monitors,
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
          investigatorResult = postOpusResult;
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
      outputExpected,
      authBlocked,
      authType,
      interactivity,
      apiCallCount,
    );
    sonnetInputTokens += judgeResult.inputTokens;
    sonnetOutputTokens += judgeResult.outputTokens;
    sonnetCalls++;

    let finalVerdict = judgeResult.verdict;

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

    if (finalVerdict.status === 'retry' && finalVerdict.feedback) {
      vlog.section('INVESTIGATOR (Judge retry)');

      // Strip any stale ref IDs (@e0, @e14, etc.) from Judge feedback.
      // Refs are per-snapshot and become invalid after page changes, so the
      // retry Investigator must target elements semantically, not by ref.
      const sanitizedFeedback = finalVerdict.feedback.replace(/@e\d+/g, '[ref removed]');
      vlog.log(`Judge feedback: ${sanitizedFeedback}`);

      // Take a FRESH snapshot before retry steps so the Investigator has
      // current refs. The Judge evaluation may have happened on a different
      // page state than where the Investigator left off.
      vlog.log('Refreshing snapshot before retry steps');
      const retrySnapshot = await extractDOM(page);
      vlog.log(`Retry snapshot: ${retrySnapshot.refs.size} interactive refs, hash=${retrySnapshot.hash}`);

      // Build the retry message with sanitized feedback + fresh DOM context
      const feedbackMessage: Anthropic.Messages.MessageParam = {
        role: 'user',
        content: `JUDGE FEEDBACK — The Judge reviewed your evidence and needs more:\n${sanitizedFeedback}\n\nFresh DOM snapshot (refs updated):\n${retrySnapshot.full}\n\nGather additional evidence addressing this feedback.`,
      };
      const retryMessages = [...(investigatorResult?.messages ?? []), feedbackMessage];

      const retryResult = await runInvestigatorLoop(
        page,
        context,
        claim,
        strategy,
        evidence,
        JUDGE_RETRY_STEPS,
        claimStartTime,
        retryMessages,
        vlog,
        claimTimeout,
        monitors,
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

      // Judge again (MUST decide this time — isRetry=true)
      // extractDOM returns SnapshotResult — Judge gets the full annotated YAML
      const [retryJudgeScreenshot, retryJudgeSnapshot] = await Promise.all([takeScreenshot(page), extractDOM(page)]);

      // If Opus wasn't used yet and we still don't have strong evidence, escalate now
      if (!opusUsed && !evidence.some((e) => e.strength === 'strong')) {
        vlog.log('Auto-escalating to Opus after retry (no strong evidence)');
        opusUsed = true;
        const summary = evidence.map((e) => `${e.type}/${e.strength}: ${e.payload.slice(0, 100)}`).join('; ');
        const opusResult = await callOpusAdvisor(
          claim,
          evidence,
          `Investigated and retried. Evidence: ${summary}`,
          'Judge asked for more evidence but investigation is stuck',
          page.url(),
          vlog,
        );
        opusAdvisorInputTokens += opusResult.inputTokens;
        opusAdvisorOutputTokens += opusResult.outputTokens;
        opusAdvisorCalls++;
        opusResponse = opusResult.response;

        // If Opus has a strategy and no verdict, run more Investigator steps
        if (opusResponse.strategy && !opusResponse.verdict_recommendation) {
          vlog.section('INVESTIGATOR (post-Opus auto-escalation)');
          const guidanceMessage: Anthropic.Messages.MessageParam = {
            role: 'user',
            content: `EXPERT GUIDANCE: ${opusResponse.strategy}\n\nSuggested steps:\n${opusResponse.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
          };
          const postEscalationMessages = [...retryResult.messages, guidanceMessage];

          const postEscalationResult = await runInvestigatorLoop(
            page,
            context,
            claim,
            strategy,
            evidence,
            OPUS_BONUS_STEPS,
            claimStartTime,
            postEscalationMessages,
            vlog,
            claimTimeout,
            monitors,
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
        }
      }

      // Recompute interactivity from the retry snapshot — page may have changed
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
        outputExpected,
        authBlocked,
        authType,
        retryInteractivity,
        retryApiCallCount,
      );
      sonnetInputTokens += retryJudgeResult.inputTokens;
      sonnetOutputTokens += retryJudgeResult.outputTokens;
      sonnetCalls++;

      finalVerdict = retryJudgeResult.verdict;
    }

    // ---- 10. Map verdict to ClaimVerification ----
    // The verdict detail gets appended to evidence for richer output
    const evidenceSummary = finalVerdict.detail
      ? `${finalVerdict.evidence} (${finalVerdict.detail})`
      : finalVerdict.evidence;

    return {
      result: {
        claim: claim.claim,
        status: finalVerdict.status as ClaimStatus,
        evidence: evidenceSummary,
      },
      opusUsed,
      opusResponse: opusResponse || undefined,
      evidence,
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
  } catch (err: any) {
    // Error during verification — return inconclusive with error info
    vlog.log(`ERROR during claim verification: ${err.message}`);
    return {
      result: {
        claim: claim.claim,
        status: 'inconclusive' as ClaimStatus,
        evidence: `Verification error: ${err.message}`,
      },
      opusUsed,
      evidence,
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
  }
}

// ============================================
// Main export: verifyClaims
// ============================================
// Orchestrates the full verification pipeline for all claims.
// Each claim gets its own isolated investigation with the full
// Preflight → Strategist → Investigator → Judge pipeline.
export async function verifyClaims(claims: VerifyClaim[], websiteUrl: string): Promise<VerificationResult> {
  const startTime = Date.now();
  const vlog = new VerifyLogger(websiteUrl);

  vlog.log(`Claims to verify (${claims.length}):`);
  claims.forEach((c, i) => vlog.log(`  [${i}] "${c.claim}" — hint: "${c.verify}"`));

  // Aggregate results
  const results: ClaimVerification[] = [];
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

  // Load learnings
  const learnings = loadLearnings();
  vlog.log(`Loaded ${learnings.length} learnings from past runs`);

  // Browser management
  let page: Page | null = null;
  let browserContext: BrowserContext | null = null;

  try {
    // Validate URL
    const parsed = new URL(ensureHttps(websiteUrl));
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return {
        verified: claims.map((c) => ({
          claim: c.claim,
          status: 'inconclusive' as ClaimStatus,
          evidence: 'Invalid URL scheme',
        })),
        stepsUsed: 0,
        totalTimeMs: Date.now() - startTime,
        error: 'Invalid URL scheme — only http/https allowed',
      };
    }

    // Launch browser
    console.log(`[Verify-v3] Starting verification for ${websiteUrl} with ${claims.length} claims`);
    const tBrowser = Date.now();
    const pageResult = await getPage();
    page = pageResult.page;
    browserContext = pageResult.context;
    vlog.log(`Browser ready (${Date.now() - tBrowser}ms)`);

    // Block fonts, media, and off-domain images (same as v1/v2)
    const targetHost = parsed.hostname;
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

    // Dismiss dialogs automatically
    page.on('dialog', (dialog) => dialog.dismiss().catch(() => {}));

    // ---- Ambient page monitors: console errors + network API calls ----
    // Attach once — they passively collect signals throughout the entire session.
    // No LLM calls, no added latency. Evidence is emitted by executeTool after
    // action button clicks (console errors, API success/failure, WebSocket detection).
    const consoleMonitor = new ConsoleMonitor();
    const networkMonitor = new NetworkMonitor();
    consoleMonitor.attach(page);
    networkMonitor.attach(page);
    const pageMonitors: PageMonitors = { console: consoleMonitor, network: networkMonitor };

    // ---- Hoisted preflight: run once for the entire site ----
    // Navigate to base URL, inject animation freeze CSS, and run preflight.
    // All subsequent claims reuse this preflight result (same site, same tech stack).
    vlog.section('PREFLIGHT (hoisted)');
    vlog.log(`Navigating to base URL: ${parsed.href}`);
    await page.goto(parsed.href, { waitUntil: 'domcontentloaded', timeout: PAGE_LOAD_TIMEOUT });

    // Inject animation freeze CSS once — persists across navigations on the same page
    await page.addStyleTag({
      content:
        '*, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }',
    });
    await page.waitForTimeout(300);

    const cachedPreflight = await runPreflight(page, parsed.href, vlog);

    // If Cloudflare blocks access, mark all claims as inconclusive immediately
    if (cachedPreflight.cloudflare) {
      vlog.log('Cloudflare detected — all claims inconclusive');
      return {
        verified: claims.map((c) => ({
          claim: c.claim,
          status: 'inconclusive' as ClaimStatus,
          evidence: 'Website behind Cloudflare protection — could not access',
        })),
        stepsUsed: 0,
        totalTimeMs: Date.now() - startTime,
      };
    }

    // ---- Process each claim sequentially ----
    for (let i = 0; i < claims.length; i++) {
      // Check total timeout
      if (Date.now() - startTime > TOTAL_TIMEOUT) {
        vlog.log(`Total timeout reached after ${i} claims`);
        // Mark remaining claims as inconclusive
        for (let j = i; j < claims.length; j++) {
          results.push({
            claim: claims[j].claim,
            status: 'inconclusive' as ClaimStatus,
            evidence: 'Total verification timeout reached',
          });
        }
        break;
      }

      vlog.section(`CLAIM ${i + 1}/${claims.length}`);

      // Compute dynamic time budget for this claim.
      // Divides remaining time equally among remaining claims, clamped between
      // MIN_CLAIM_TIMEOUT and CLAIM_TIMEOUT. This ensures every claim gets investigated
      // instead of the first 2 claims hogging all the time.
      const elapsed = Date.now() - startTime;
      const remaining = TOTAL_TIMEOUT - elapsed;
      const remainingClaims = claims.length - i;
      const dynamicTimeout = Math.max(MIN_CLAIM_TIMEOUT, Math.min(CLAIM_TIMEOUT, remaining / remainingClaims));
      vlog.log(
        `Dynamic timeout: ${Math.round(dynamicTimeout / 1000)}s (${remainingClaims} claims remaining, ${Math.round(remaining / 1000)}s total remaining)`,
      );

      // Verify this single claim
      const claimResult = await verifySingleClaim(
        page,
        browserContext,
        claims[i],
        parsed.href,
        learnings,
        vlog,
        cachedPreflight,
        dynamicTimeout,
        pageMonitors,
      );

      // Record result
      results.push(claimResult.result);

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
      totalSteps += claimResult.sonnetCalls; // Each Sonnet call roughly = 1 step

      // Update learning scores for used learnings
      const success = claimResult.result.status === 'verified';
      for (const learningId of claimResult.usedLearningIds) {
        updateLearningScore(learningId, success);
      }

      // Save new learning if Opus helped and we have strong EXECUTION evidence.
      // The activation model requires execution_succeeded or real_output_observed with
      // strength=strong — mere UI presence (capability_detected) is not worth saving.
      // This ensures learnings capture actual activation patterns, not just "found a page".
      // Relaxed save gate: save Opus strategies even without strong execution evidence.
      // This lets us capture learnings from auth-gated sites, partially tested features, etc.
      // Old gate required isStrongExecution — too strict, resulting in 0 learnings across 19 runs.
      if (
        claimResult.opusUsed &&
        claimResult.opusResponse?.learnable &&
        (claimResult.result.status === 'verified' || claimResult.result.status === 'larp')
      ) {
        // Build proof sketch from strong evidence
        const proofSketch = claimResult.evidence
          .filter((e) => e.strength === 'strong')
          .map((e) => `${e.type}: ${e.payload.slice(0, 150)}`)
          .join('; ');

        // Extract keywords from the claim for future matching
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

        saveLearning(newLearning);
        vlog.log(`Saved new learning: "${newLearning.site_pattern}"`);
      }

      vlog.log(`Claim ${i + 1} result: ${claimResult.result.status} — ${claimResult.result.evidence}`);
    }
  } catch (err: any) {
    // Top-level error (browser launch, etc.)
    console.error('[Verify-v3] Verification error:', err.message);
    vlog.log(`FATAL ERROR: ${err.message}`);

    // Mark any unresolved claims as inconclusive
    const resolvedClaims = new Set(results.map((r) => r.claim));
    for (const c of claims) {
      if (!resolvedClaims.has(c.claim)) {
        results.push({
          claim: c.claim,
          status: 'inconclusive' as ClaimStatus,
          evidence: `Verification interrupted: ${err.message}`,
        });
      }
    }
  } finally {
    // Clean up browser context
    if (browserContext) {
      await closePage(browserContext);
    }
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
  results.forEach((r) => vlog.log(`  ${r.status}: "${r.claim}" — ${r.evidence.slice(0, 200)}`));
  vlog.log('');
  vlog.log(`Total: ${totalSteps} steps, ${totalMs}ms, ${results.length} claims`);
  vlog.log(
    `Sonnet: ${totalSonnetCalls} calls, ${totalSonnetInputTokens} in + ${totalSonnetOutputTokens} out tokens, $${sonnetCost.toFixed(4)}`,
  );
  // Only log Opus categories that were actually used (skip 0-call lines)
  if (totalOpusUnlockCalls > 0) {
    vlog.log(
      `Opus Input Unlock: ${totalOpusUnlockCalls} calls, ${totalOpusUnlockInputTokens} in + ${totalOpusUnlockOutputTokens} out tokens, $${opusUnlockCost.toFixed(4)}`,
    );
  }
  if (totalOpusFallbackCalls > 0) {
    vlog.log(
      `Opus Fallback: ${totalOpusFallbackCalls} calls, ${totalOpusFallbackInputTokens} in + ${totalOpusFallbackOutputTokens} out tokens, $${opusFallbackCost.toFixed(4)}`,
    );
  }
  if (totalOpusAdvisorCalls > 0) {
    vlog.log(
      `Opus Advisor: ${totalOpusAdvisorCalls} calls, ${totalOpusAdvisorInputTokens} in + ${totalOpusAdvisorOutputTokens} out tokens, $${opusAdvisorCost.toFixed(4)}`,
    );
  }
  vlog.log(`Opus total: ${totalOpusCalls} calls, $${totalOpusCost.toFixed(4)}`);
  vlog.log(`Total cost: $${totalCost.toFixed(4)}`);
  vlog.flush();

  console.log(
    `[Verify-v3] Done: ${totalSteps} steps, ${totalMs}ms, ${results.length} claims, ` +
      `Sonnet: ${totalSonnetCalls} calls $${sonnetCost.toFixed(4)}, ` +
      `Opus: ${totalOpusCalls} calls $${totalOpusCost.toFixed(4)} ` +
      `(unlock=${totalOpusUnlockCalls} fallback=${totalOpusFallbackCalls} advisor=${totalOpusAdvisorCalls}), ` +
      `Total: $${totalCost.toFixed(4)}`,
  );

  return {
    verified: results,
    stepsUsed: totalSteps,
    totalTimeMs: totalMs,
    apiCost: totalCost,
    llmCalls: totalSonnetCalls + totalOpusCalls,
  };
}
