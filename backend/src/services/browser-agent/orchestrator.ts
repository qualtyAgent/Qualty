// ============================================
// orchestrator.ts — verifySingleClaim + main verifyClaims export
// ============================================
// Orchestrates the full verification pipeline for all claims.
// Each claim gets its own isolated investigation with the full
// Preflight → Strategist → Investigator → Judge pipeline.

import Anthropic from '@anthropic-ai/sdk';
import { BrowserContext, Page } from 'playwright';

import { closePage, getContext } from '../browser/browser.runtime';
import { callJudge, callOpusAdvisor, callStrategist, isOutputExpected } from './agents';
import {
  BASE_STEPS,
  CLAIM_STAGGER_MS,
  CLAIM_TIMEOUT,
  JUDGE_RETRY_STEPS,
  OPUS_BONUS_STEPS,
  OPUS_FALLBACK_MIN_REMAINING_MS,
  OPUS_INPUT_COST,
  OPUS_OUTPUT_COST,
  PAGE_LOAD_TIMEOUT,
  SKIP_STRATEGIST,
  SONNET_INPUT_COST,
  SONNET_OUTPUT_COST,
} from './config';

import { runInvestigatorLoop } from './investigator';
import { findRelevantLearnings, loadLearnings, randomId, saveLearning, updateLearningScore } from './learnings';
// LLM scheduler — all API calls go through this for rate limiting
import { createScheduler, LLMScheduler } from './llmScheduler';
import { ClaimLogger, VerifyLogger, VLog } from './logger';
// Pool for running claim pipelines concurrently
import { PoolResult, runClaimPool } from './pool';
import { runPreflight } from './preflight';
import {
  analyzeInteractivity,
  ClaimStatus,
  ClaimVerification,
  EvidenceArtifact,
  Learning,
  OpusResponse,
  PreflightReport,
  SingleClaimResult,
  VerificationResult,
  VerifyClaim,
} from './types';
import { extractDOM } from './utils/domSummary';
import { ConsoleMonitor, NetworkMonitor, PageMonitors } from './utils/pageMonitors';
import { ensureHttps } from './utils/safeUrl';
import { takeScreenshot } from './utils/screenshot';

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
  vlog: VLog, // Accepts both VerifyLogger (unprefixed) and ClaimLogger (auto-prefixed with [CN])
  scheduler: LLMScheduler, // Centralized LLM gateway — all API calls go through this
  cachedPreflight?: PreflightReport, // Hoisted preflight from verifyClaims — skip re-running if provided
  claimTimeout: number = CLAIM_TIMEOUT, // Dynamic time budget for this claim (defaults to global CLAIM_TIMEOUT)
  monitors?: PageMonitors, // Ambient console + network monitors (attached in verifyClaims)
): Promise<SingleClaimResult> {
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

  // Opus state
  let opusUsed = false;
  let opusResponse: OpusResponse | null = null;
  let usedLearningIds: string[] = [];

  // Determine if this claim expects an observable output artifact (Copy URL, generate, export, etc.).
  // Used by the Judge override logic — "verified" requires real_output_observed when true.
  const outputExpected = isOutputExpected(claim.pass_condition);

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

  // Centralized Opus escalation gate.
  // Skips expensive Opus calls when the claim is already timed out or near timeout.
  const canRunOpusEscalation = (tag: string): boolean => {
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
          scheduler,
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
        claimClockStartTime,
        [],
        vlog,
        scheduler,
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
      claimClockStartTime = investigatorResult.claimClockStartTime;
      claimTimedOut = claimTimedOut || investigatorResult.timedOut;

      // ---- 7. Handle Opus escalation if requested ----
      if (investigatorResult.guidanceRequested) {
        if (canRunOpusEscalation('OPUS_GUIDANCE')) {
          opusUsed = true;
          const opusResult = await callOpusAdvisor(
            claim,
            evidence,
            investigatorResult.guidanceTried,
            investigatorResult.guidanceStuckReason,
            page.url(),
            vlog,
            scheduler,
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
            claimClockStartTime = postOpusResult.claimClockStartTime;
            claimTimedOut = claimTimedOut || postOpusResult.timedOut;
            investigatorResult = postOpusResult;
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
      const retryRemainingMs = getClaimRemainingMs();
      if (claimTimedOut || retryRemainingMs <= 0) {
        claimTimedOut = true;
        vlog.log('[JUDGE_RETRY] skipping retry — claim timeout reached');
        finalVerdict = {
          status: 'larp',
          evidence: finalVerdict.evidence,
          detail: 'retry skipped — claim timeout reached',
        };
      } else {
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
          content: `\
JUDGE FEEDBACK — The Judge reviewed your evidence and needs more:\n${sanitizedFeedback}

Fresh DOM snapshot (refs updated):\n${retrySnapshot.full}

Gather additional evidence addressing this feedback.`,
        };
        const retryMessages = [...(investigatorResult?.messages ?? []), feedbackMessage];
        const evidenceCountBeforeRetry = evidence.length;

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
        claimClockStartTime = retryResult.claimClockStartTime;
        claimTimedOut = claimTimedOut || retryResult.timedOut;

        const retryAddedEvidence = evidence.length > evidenceCountBeforeRetry;
        if (!retryAddedEvidence) {
          // Retry produced no new evidence — avoid another expensive judge/escalation cycle.
          vlog.log('[JUDGE_RETRY] no new evidence from retry — forcing final non-retry verdict');
          finalVerdict = {
            status: 'larp',
            evidence: finalVerdict.evidence,
            detail: 'retry requested but no additional evidence gathered',
          };
        } else {
          // Judge again (MUST decide this time — isRetry=true)
          // extractDOM returns SnapshotResult — Judge gets the full annotated YAML
          const [retryJudgeScreenshot, retryJudgeSnapshot] = await Promise.all([
            takeScreenshot(page),
            extractDOM(page),
          ]);

          // If Opus wasn't used yet and we still don't have strong evidence, escalate now.
          // Guarded by wall-clock budget to avoid expensive calls near timeout.
          if (
            !opusUsed &&
            !evidence.some((e) => e.strength === 'strong') &&
            canRunOpusEscalation('OPUS_AUTO_ESCALATION')
          ) {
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
              scheduler,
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
              claimClockStartTime = postEscalationResult.claimClockStartTime;
              claimTimedOut = claimTimedOut || postEscalationResult.timedOut;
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

          finalVerdict = retryJudgeResult.verdict;
        }
      }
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
export async function verifyClaims(claims: VerifyClaim[], websiteUrl: string): Promise<VerificationResult> {
  const startTime = Date.now();
  const vlog = new VerifyLogger(websiteUrl);

  vlog.log(`Claims to verify (${claims.length}):`);
  claims.forEach((c, i) => vlog.log(`  [${i}] "${c.claim}" — pass: "${c.pass_condition}"`));

  // Aggregate results — pre-allocate to maintain original claim order
  const results: ClaimVerification[] = new Array(claims.length);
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

  // Load learnings (read-only during parallel execution — saves happen after)
  const learnings = loadLearnings();
  vlog.log(`Loaded ${learnings.length} learnings from past runs`);

  // Browser management — context-level (pages created per-claim)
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

    // Close the preflight page — no longer needed. Claim pages navigate independently.
    await preflightPage.close();
    vlog.log('Preflight page closed — claim pages will navigate independently');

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

    // ---- Create LLM scheduler for this run ----
    // All claim pipelines share this scheduler. It controls how many API calls
    // are in-flight simultaneously and enforces spacing to avoid rate limits.
    const scheduler = createScheduler();

    // ---- Run claims in parallel via pool ----
    // Each claim gets its own browser page, monitors, and isolated state.
    // Launch all claims immediately and let the shared LLM scheduler enforce
    // API throughput (max_inflight + spacing). This avoids late-start claims.
    const claimConcurrency = Math.max(1, claims.length);
    // The pool controls concurrency with
    // staggered launches to avoid simultaneous page loads.
    vlog.section('PARALLEL CLAIM EXECUTION');
    vlog.log(`\
Launching ${claims.length} claims in parallel (concurrency=${claimConcurrency}, stagger=${CLAIM_STAGGER_MS}ms)`);

    poolResults = await runClaimPool(
      claims.map((claim, i) => async () => {
        // Create a per-claim logger that auto-prefixes all log/section calls
        // with [C1], [C2], etc. This makes interleaved parallel logs readable.
        const cvlog = new ClaimLogger(vlog, i);
        cvlog.section(`CLAIM ${i + 1}/${claims.length}: "${claim.claim}"`);

        // Create a fresh page + monitors for this claim
        const { page: claimPage, monitors: claimMonitors } = await setupClaimPage(
          browserContext!,
          targetHost,
          cvlog,
        );

        try {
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
            scheduler,
            cachedPreflight,
            CLAIM_TIMEOUT, // Each claim gets the full timeout since they run in parallel
            claimMonitors,
          );

          cvlog.log(`Result: ${claimResult.result.status} — ${claimResult.result.evidence.slice(0, 150)}`);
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
        // Claim pipeline threw an error — mark as inconclusive
        const errMsg = poolResult.error instanceof Error ? poolResult.error.message : String(poolResult.error);
        vlog.claimLog(i, `POOL ERROR: ${errMsg}`);
        results[i] = {
          claim: claims[i].claim,
          status: 'inconclusive' as ClaimStatus,
          evidence: `Verification error: ${errMsg}`,
        };
        continue;
      }

      const claimResult = poolResult.value;
      results[i] = claimResult.result;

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
      totalSteps += claimResult.sonnetCalls;

      // Update learning scores for used learnings
      const success = claimResult.result.status === 'verified';
      for (const learningId of claimResult.usedLearningIds) {
        updateLearningScore(learningId, success);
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

        saveLearning(newLearning);
        vlog.log(`Saved new learning: "${newLearning.site_pattern}"`);
      }

      vlog.log(`Claim ${i + 1} result: ${claimResult.result.status} — ${claimResult.result.evidence}`);
    }
  } catch (err: any) {
    // Top-level error (browser launch, preflight failure, etc.)
    console.error('[Verify-v3] Verification error:', err.message);
    vlog.log(`FATAL ERROR: ${err.message}`);

    // Mark any unresolved claims as inconclusive
    for (let i = 0; i < claims.length; i++) {
      if (!results[i]) {
        results[i] = {
          claim: claims[i].claim,
          status: 'inconclusive' as ClaimStatus,
          evidence: `Verification interrupted: ${err.message}`,
        };
      }
    }
  } finally {
    // Clean up the entire browser context (closes all remaining pages)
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
  vlog.flush();

  console.log(
    `[Verify-v3] Done: ${totalSteps} steps, ${totalMs}ms, ${results.length} claims (parallel), ` +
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
