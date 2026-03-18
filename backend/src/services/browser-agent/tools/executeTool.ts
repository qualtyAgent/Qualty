// ============================================
// tools/executeTool.ts — Tool execution dispatcher
// ============================================
// Routes the Investigator's chosen tool to the correct handler.
// Returns the tool result text and optionally an updated
// SnapshotResult (from snapshot_interactive).

import { BrowserContext, Page } from 'playwright';

import type { EmailToolContext } from '../email';
import { VLog } from '../logger';
import { EvidenceArtifact, RefEntry, SnapshotResult } from '../types';
import { classifyNetworkResult, isCrashError, isHandledError, PageMonitors } from '../utils/pageMonitors';
import type { BalanceSnapshot, DrainReport, WalletSession } from '../wallet';
import { executeClick } from './click';
import { classifyClientErrorStatus, partitionClientErrors } from './clientErrorPolicy';
import { injectClipboardHook, isCopyAction, readCapturedClipboard } from './clipboardHook';
import { executeConnectWallet } from './connectWallet';
import { executeDeclareBudgetLimited } from './declareBudgetLimited';
import { executeDeclareCaptchaBlocked } from './declareCaptchaBlocked';
import { executeDeclareCredentialBlocked } from './declareCredentialBlocked';
import { executeDeclareExternalPlatform } from './declareExternalPlatform';
import { executeDismissOverlay } from './dismissOverlay';
import { executeEnterOtp } from './enterOtp';
import { executeFetchTokenAddress } from './fetchTokenAddress';
import { executeFillForm } from './fillForm';
import { executeGetEmail } from './getEmail';
import { executeGetEmailOtp } from './getEmailOtp';
import { executeGetWalletBalance } from './getWalletBalance';
import { executeGotoUrl } from './gotoUrl';
import { executeHttpRequest } from './httpRequest';
import { executeOpenTab } from './openTab';
import { isActionLabel, runPostActionProbe } from './postActionProbe';
import { executeReadPageText } from './readPageText';
import { executeReportEvidence } from './reportEvidence';
import { executeRunJavascript } from './runJavascript';
import { executeScrollDown } from './scrollDown';
import { executeSnapshotInteractive } from './snapshotInteractive';
import { executeSwapTokens } from './swapTokens';
import { executeTypeText } from './typeText';
import { executeUploadFile } from './uploadFile';
import { executeVerifyTransaction } from './verifyTransaction';
import { executeWait } from './wait';

// Tool result type — includes optional updatedSnapshot for snapshot_interactive.
// When present, the investigator loop should update its current refs and hash.
export interface ToolResult {
  text: string;
  updatedSnapshot?: SnapshotResult; // Only set by snapshot_interactive tool
  drainDetected?: boolean; // Set to true when checkForDrain finds unauthorized outflow
  drainReport?: DrainReport; // The drain report — only present when drainDetected is true
  stopRequested?: boolean; // Set to true when the agent calls stop_investigation
}

// Wallet context threaded from orchestrator -> investigator -> executeTool.
// Both fields are null when wallet is not configured for the current scan.
// Defined here so tool handlers (getWalletBalance, swapTokens) can import the type,
// and investigator.ts / orchestrator.ts can import it from the same place.
export interface WalletToolContext {
  session: WalletSession | null; // null = no wallet for this scan
  scannedTokenAddress: string | null; // The token being scanned (for balance highlighting)

  // Cumulative spending from backend-side Jupiter swaps (in lamports).
  // Jupiter swaps go through Node.js (not the browser IIFE), so they bypass
  // the browser-side __WALLET_BUDGET__ enforcement. This field mirrors that
  // tracking server-side, allowing the swap_tokens handler to check
  // `backendSpentLamports + swapCost <= sessionBudget` before executing.
  // The on-chain balance is the ultimate source of truth, but this counter
  // provides a fast pre-check without an RPC call.
  backendSpentLamports: number;

  // Balance snapshot taken right after wallet funding — the clean baseline.
  // Used by the post-tool drain check to detect unauthorized outflows.
  // null when wallet is not funded or snapshot failed (drain check skipped).
  initialSnapshot: BalanceSnapshot | null;

  // On-demand funding callback — invoked by tool handlers (swapTokens, connectWallet)
  // when they discover the wallet needs funding mid-scan. Uses a single-execution guard
  // so concurrent callers share one Promise (no double-funding).
  // Returns true if wallet is funded (or was already funded), false on failure.
  // Only present when WALLET_ENABLED is true; undefined when wallet is not configured.
  fundOnDemand?: (vlog: VLog) => Promise<boolean>;
}

// ============================================
// Transaction-producing tools — drain check runs after these
// ============================================
// Tools that can trigger on-chain activity. After each of these executes,
// we take a fresh balance snapshot and compare against the initial to detect drains.
//
// swap_tokens: Node.js Jupiter swap (always produces a transaction)
// connect_wallet: may trigger signAndSendTransaction when dApp auto-sends
// click: may trigger transaction popups when wallet is connected
// run_javascript: may trigger arbitrary wallet interactions
const TRANSACTION_TOOLS = new Set(['swap_tokens', 'connect_wallet', 'click', 'run_javascript']);

function parseHttpStatus(text: string): number | null {
  const match = text.match(/HTTP\s+(\d{3})/i);
  return match ? parseInt(match[1], 10) : null;
}

function summarizeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.pathname || '/';
  } catch {
    return url;
  }
}

function isDocLikePath(url: string): boolean {
  return /skill\.md|skills?\.md|docs?|manual|reference|openapi|swagger/i.test(url);
}

function pushEvidenceOnce(evidence: EvidenceArtifact[], artifact: EvidenceArtifact): boolean {
  const payloadKey = artifact.payload.slice(0, 160);
  const duplicate = evidence.some(
    (existing) =>
      existing.type === artifact.type &&
      existing.stage === artifact.stage &&
      existing.location === artifact.location &&
      existing.payload.slice(0, 160) === payloadKey,
  );
  if (duplicate) return false;
  evidence.push(artifact);
  return true;
}

// Check whether a URL is on the same site as the website being verified.
// Compares base domains (strips leading "www." and subdomains like "docs.", "api.", "app.").
// Returns false for completely external domains (github.com, jup.ag, etc.).
function isSameSite(requestUrl: string, siteHost: string): boolean {
  try {
    const requestHost = new URL(requestUrl).hostname.toLowerCase();
    const normalizedSite = siteHost.toLowerCase();

    // Extract base domain: "docs.molt.id" → "molt.id", "www.molt.id" → "molt.id"
    const getBaseDomain = (host: string): string => {
      const parts = host.split('.');
      // For two-part domains (molt.id, github.com) return as-is
      if (parts.length <= 2) return host;
      // For three+ parts, return last two (e.g., docs.molt.id → molt.id)
      return parts.slice(-2).join('.');
    };

    return getBaseDomain(requestHost) === getBaseDomain(normalizedSite);
  } catch {
    return true; // If URL parsing fails, don't skip (safe default)
  }
}

function pushAutoHttpEvidence(
  source: 'http_request' | 'open_tab' | 'goto_url',
  url: string,
  resultText: string,
  evidence: EvidenceArtifact[],
  vlog: VLog,
  siteHost: string = '', // Hostname of the website being verified (e.g., "www.molt.id")
): void {
  const status = parseHttpStatus(resultText);
  if (!status) return;

  const location = url;
  const fragment = `${source} ${summarizeUrl(url)}`;

  if (status === 404) {
    // Skip 404 auto-evidence for off-site URLs entirely.
    // A 404 on github.com or docs.molt.id tells us nothing about whether
    // the feature exists in the actual product — the investigator just
    // guessed a wrong URL on a different site.
    if (siteHost && !isSameSite(url, siteHost)) {
      vlog.log(`  [AUTO_EVIDENCE] ${source} -> HTTP 404 SKIPPED (off-site: ${url})`);
      return;
    }
    const doc404 = isDocLikePath(url);
    const emitted = pushEvidenceOnce(evidence, {
      type: 'negative',
      stage: 'negative',
      claim_fragment: fragment,
      location,
      payload: `${source} returned 404 for ${url}${doc404 ? ' (docs endpoint missing)' : ''}`,
      // Keep docs 404 at medium so unrelated docs misses do not single-handedly
      // force a claim-level conclusive negative verdict.
      strength: 'medium',
      auto: true,
    });
    if (emitted) {
      vlog.log(`  [AUTO_EVIDENCE] ${source} -> HTTP 404 (${doc404 ? 'docs negative' : 'negative'})`);
    }
    return;
  }

  if (status === 401 || status === 403) {
    const emitted = pushEvidenceOnce(evidence, {
      type: 'api',
      stage: 'interaction_possible',
      claim_fragment: fragment,
      location,
      payload: `${source} reached endpoint requiring auth (${status}) at ${url}`,
      strength: 'medium',
      auto: true,
    });
    if (emitted) {
      vlog.log(`  [AUTO_EVIDENCE] ${source} -> HTTP ${status} (auth required)`);
    }
    return;
  }

  if (status >= 500) {
    const emitted = pushEvidenceOnce(evidence, {
      type: 'negative',
      stage: 'execution_attempted',
      claim_fragment: fragment,
      location,
      payload: `${source} returned server error ${status} at ${url}`,
      strength: 'medium',
      auto: true,
    });
    if (emitted) {
      vlog.log(`  [AUTO_EVIDENCE] ${source} -> HTTP ${status} (server error)`);
    }
    return;
  }

  const clientClass = classifyClientErrorStatus(status);
  if (clientClass === 'validation_or_conflict') {
    const emitted = pushEvidenceOnce(evidence, {
      type: 'api',
      stage: 'execution_attempted',
      claim_fragment: fragment,
      location,
      payload: `${source} reached active endpoint at ${url} with HTTP ${status} (request semantically processed)`,
      strength: 'medium',
      auto: true,
    });
    if (emitted) {
      vlog.log(`  [AUTO_EVIDENCE] ${source} -> HTTP ${status} (functional backend signal)`);
    }
    return;
  }

  if (clientClass === 'rate_limited') {
    const emitted = pushEvidenceOnce(evidence, {
      type: 'api',
      stage: 'execution_attempted',
      claim_fragment: fragment,
      location,
      payload: `${source} hit rate limit (HTTP 429) at ${url} — backend reachable but throttled`,
      strength: 'medium',
      auto: true,
    });
    if (emitted) {
      vlog.log(`  [AUTO_EVIDENCE] ${source} -> HTTP 429 (rate limited)`);
    }
    return;
  }

  if (clientClass === 'generic_client_error') {
    const emitted = pushEvidenceOnce(evidence, {
      type: 'api',
      stage: 'execution_attempted',
      claim_fragment: fragment,
      location,
      payload: `${source} reached ${url} with HTTP ${status} (client-side rejection)`,
      strength: 'medium',
      auto: true,
    });
    if (emitted) {
      vlog.log(`  [AUTO_EVIDENCE] ${source} -> HTTP ${status} (client error attempt)`);
    }
    return;
  }

  if (status >= 200 && status < 400) {
    if (source === 'goto_url') {
      // Navigation-level 2xx/3xx reachability is too noisy as evidence.
      // Keep meaningful non-success signals above (404/auth/5xx/429/etc.).
      return;
    }
    const emitted = pushEvidenceOnce(evidence, {
      type: 'api',
      stage: 'capability_detected',
      claim_fragment: fragment,
      location,
      payload: `${source} reached ${url} with HTTP ${status}`,
      strength: 'weak',
      auto: true,
    });
    if (emitted) {
      vlog.log(`  [AUTO_EVIDENCE] ${source} -> HTTP ${status} (reachable endpoint)`);
    }
  }
}

export async function executeTool(
  page: Page,
  context: BrowserContext,
  toolName: string,
  toolInput: Record<string, unknown>,
  evidence: EvidenceArtifact[],
  refMap: Map<string, RefEntry>,
  vlog: VLog,
  monitors?: PageMonitors, // Ambient console + network monitors (optional — not available in Opus mini-loop)
  walletContext?: WalletToolContext, // Wallet session + scanned token address (optional — null/undefined = no wallet)
  emailContext?: EmailToolContext, // Email session for get_temp_email / get_email_otp (optional)
  cumulativeWaitMs?: number, // Total ms already waited during this claim (for the wait tool's per-claim cap)
  totalSteps?: number, // Total investigation steps (httpReq + uiExec) — for declare tool premature-exit guards
  siteHost?: string, // Hostname of the website being verified — used to skip off-site 404 auto-evidence
): Promise<ToolResult> {
  // Global safety net: catch any unexpected crash from tool handlers.
  // LLMs occasionally pass malformed inputs that individual handlers don't guard against.
  // Without this, an unhandled error kills the entire claim verification mid-run.
  try {
    // Execute the tool via the switch dispatch, then run post-tool drain check.
    // The dispatch is wrapped in an async helper so we can capture the result
    // before the drain check runs (each case returns directly from the helper).
    const toolResult = await (async (): Promise<ToolResult> => {
      switch (toolName) {
        case 'click': {
          // Log how the LLM targeted the element — ref, role, or text
          const clickRef = toolInput.ref as string | undefined;
          const clickRole = toolInput.role as string | undefined;
          const clickText = toolInput.text as string | undefined;
          if (clickRef) {
            // Ref-based: show the resolved entry for debugging
            const entry = refMap.get(clickRef);
            if (entry) {
              vlog.log(`  [click] ref ${clickRef} → ${entry.role} "${entry.name}" (nth=${entry.nth})`);
            } else {
              vlog.log(`  [click] ref ${clickRef} (NOT FOUND in current refMap — will attempt stale-ref recovery)`);
            }
          } else if (clickRole) {
            vlog.log(`  [click] role-based: ${clickRole} "${clickText}"`);
          } else {
            vlog.log(`  [click] text-based: "${clickText}" (no ref or role provided)`);
          }
          // Capture URL before click for post-action probe URL-change detection
          const urlBeforeClick = page.url();

          // Mark monitor positions before click — used after to detect new errors/API calls
          const consoleMark = monitors?.console.mark();
          const networkMark = monitors?.network.mark();

          // --- Clipboard hook (FIX 4) ---
          // If the click target looks like a Copy button, inject the clipboard.writeText
          // interceptor BEFORE the click so we can capture the copied string.
          // Determine the pre-click label for Copy detection.
          const preClickLabel = clickRef && refMap.has(clickRef) ? refMap.get(clickRef)!.name : clickText || '';
          if (preClickLabel && isCopyAction(preClickLabel)) {
            await injectClipboardHook(page, vlog);
          }

          // Pass vlog so click can log REF_STALE_REFRESH events.
          // executeClick now returns updatedSnapshot when stale-ref recovery triggers a refresh.
          const clickResult = await executeClick(page, toolInput, refMap, vlog);
          // Log whether the click succeeded and which strategy worked
          if (clickRef && clickResult.text.includes('→')) {
            vlog.log(`  [click] ref hit`);
          } else if (clickRole && clickResult.text.startsWith(`Clicked ${clickRole}`)) {
            vlog.log(`  [click] role-based hit`);
          } else if (clickResult.text.startsWith(`Clicked "`)) {
            vlog.log(`  [click] text-based fallback succeeded`);
          }

          // --- Post-action probe (FIX 3) ---
          // If the click target looks like an action button (Set, Save, Submit, Generate,
          // Create, Copy, Export, Connect, Start), run a deterministic probe to detect
          // success signals (toasts, URL changes, output URLs) and auto-emit evidence.
          // Only runs if the click actually succeeded (result text starts with "Clicked").
          const clickSucceeded = clickResult.text.startsWith('Clicked');
          // Determine the action label from the resolved entry name, role+text, or plain text.
          // Check both original refMap and any refreshed snapshot from stale-ref recovery.
          const resolvedRefMap = clickResult.updatedSnapshot?.refs ?? refMap;
          const actionLabel =
            clickRef && resolvedRefMap.has(clickRef) ? resolvedRefMap.get(clickRef)!.name : clickText || '';
          if (clickSucceeded && actionLabel && isActionLabel(actionLabel)) {
            const emittedUiAttempt = pushEvidenceOnce(evidence, {
              type: 'ui',
              stage: 'execution_attempted',
              claim_fragment: actionLabel,
              location: page.url(),
              payload: `UI action "${actionLabel}" was triggered to test the claimed workflow.`,
              strength: 'medium',
              auto: true,
            });
            if (emittedUiAttempt) {
              vlog.log(`  [AUTO_EVIDENCE] click -> UI execution attempt captured for "${actionLabel}"`);
            }
            await runPostActionProbe(page, evidence, urlBeforeClick, actionLabel, vlog);
          }

          // --- Ambient monitor analysis (after action button clicks) ---
          // If monitors are attached and this was an action button click, check what
          // happened at the console + network level. This catches:
          // - JS crashes after clicking (TypeError, etc.) → negative evidence
          // - API calls that succeeded (2xx) → strong positive evidence
          // - API calls with client errors (4xx) → execution attempt signal (not success)
          // - API calls with server errors (5xx) → negative evidence (broken server)
          // - No API calls at all → weak negative (dead button / possible larp)
          if (monitors && clickSucceeded && actionLabel && isActionLabel(actionLabel)) {
            // Small delay to let async network requests complete
            await page.waitForTimeout(300);

            const newErrors = monitors.console.getNewSince(consoleMark!);
            const newApiCalls = monitors.network.getNewApiCallsSince(networkMark!);

            // --- Console crash detection ---
            // Filter to real crash errors (TypeError, uncaught, etc.) — skip warnings
            const crashErrors = newErrors.filter((e) => isCrashError(e.text));
            if (crashErrors.length > 0) {
              evidence.push({
                type: 'negative',
                stage: 'execution_attempted',
                claim_fragment: actionLabel,
                location: page.url(),
                payload: `JS crash after "${actionLabel}": ${crashErrors
                  .map((e) => e.text)
                  .join('; ')
                  .slice(0, 300)}`,
                strength: 'medium',
                auto: true,
              });
              vlog.log(`  [MONITOR] ${crashErrors.length} crash error(s) after "${actionLabel}"`);
            }

            // --- Network activity classification ---
            if (newApiCalls.length > 0) {
              const serverErrors = newApiCalls.filter((c) => c.status >= 500);
              const clientErrors = newApiCalls.filter((c) => c.status >= 400 && c.status < 500);
              const partitionedClient = partitionClientErrors(clientErrors);
              const successes = newApiCalls.filter((c) => c.status >= 200 && c.status < 400);

              if (serverErrors.length > 0) {
                // 5xx = server is crashing — broken, not larp
                evidence.push({
                  type: 'negative',
                  stage: 'execution_attempted',
                  claim_fragment: actionLabel,
                  location: page.url(),
                  payload: `Server error after "${actionLabel}": ${serverErrors
                    .map((c) => `${c.method} ${c.url} → ${c.status}`)
                    .join('; ')
                    .slice(0, 300)}`,
                  strength: 'medium',
                  auto: true,
                });
                vlog.log(`  [MONITOR] Server error(s): ${serverErrors.map((c) => `${c.status}`).join(', ')}`);
              }
              if (partitionedClient.validationOrConflict.length > 0) {
                const validationSummary = partitionedClient.validationOrConflict
                  .map((c) => `${c.method} ${c.url} → ${c.status}`)
                  .join('; ')
                  .slice(0, 300);
                evidence.push({
                  type: 'api',
                  stage: 'execution_attempted',
                  claim_fragment: actionLabel,
                  location: page.url(),
                  payload: `Backend semantically processed request after "${actionLabel}": ${validationSummary}`,
                  strength: 'strong',
                  auto: true,
                });
                vlog.log(
                  `\
  [MONITOR] Functional 4xx signal after "${actionLabel}": ${partitionedClient.validationOrConflict
    .map((c) => `${c.status}`)
    .join(', ')}`,
                );
              }
              if (partitionedClient.rateLimited.length > 0) {
                evidence.push({
                  type: 'api',
                  stage: 'execution_attempted',
                  claim_fragment: actionLabel,
                  location: page.url(),
                  payload: `Backend rate-limited request(s) after "${actionLabel}": ${partitionedClient.rateLimited
                    .map((c) => `${c.method} ${c.url} → ${c.status}`)
                    .join('; ')
                    .slice(0, 300)}`,
                  strength: 'medium',
                  auto: true,
                });
                vlog.log(
                  `\
  [MONITOR] Backend 429 after "${actionLabel}": ${partitionedClient.rateLimited.map((c) => `${c.status}`).join(', ')}`,
                );
              }
              if (partitionedClient.authRequired.length > 0) {
                evidence.push({
                  type: 'api',
                  stage: 'interaction_possible',
                  claim_fragment: actionLabel,
                  location: page.url(),
                  payload: `Backend requested auth after "${actionLabel}": ${partitionedClient.authRequired
                    .map((c) => `${c.method} ${c.url} → ${c.status}`)
                    .join('; ')
                    .slice(0, 300)}`,
                  strength: 'medium',
                  auto: true,
                });
                vlog.log(
                  `\
  [MONITOR] Backend auth-required after "${actionLabel}": ${partitionedClient.authRequired
    .map((c) => `${c.status}`)
    .join(', ')}`,
                );
              }
              if (partitionedClient.notFound.length > 0) {
                evidence.push({
                  type: 'negative',
                  stage: 'execution_attempted',
                  claim_fragment: actionLabel,
                  location: page.url(),
                  payload: `Missing backend route after "${actionLabel}": ${partitionedClient.notFound
                    .map((c) => `${c.method} ${c.url} → ${c.status}`)
                    .join('; ')
                    .slice(0, 300)}`,
                  strength: 'medium',
                  auto: true,
                });
                vlog.log(
                  `\
  [MONITOR] Backend 404 after "${actionLabel}": ${partitionedClient.notFound.map((c) => `${c.status}`).join(', ')}`,
                );
              }
              if (partitionedClient.genericClient.length > 0) {
                evidence.push({
                  type: 'api',
                  stage: 'execution_attempted',
                  claim_fragment: actionLabel,
                  location: page.url(),
                  payload: `Backend returned client response after "${actionLabel}": ${partitionedClient.genericClient
                    .map((c) => `${c.method} ${c.url} → ${c.status}`)
                    .join('; ')
                    .slice(0, 300)}`,
                  strength: 'medium',
                  auto: true,
                });
                vlog.log(
                  `\
  [MONITOR] Ambiguous 4xx after "${actionLabel}": ${partitionedClient.genericClient
    .map((c) => `${c.status}`)
    .join(', ')}`,
                );
              }
              if (successes.length > 0) {
                // 2xx/3xx = API call succeeded — strong positive
                evidence.push({
                  type: 'api',
                  stage: 'execution_succeeded',
                  claim_fragment: actionLabel,
                  location: page.url(),
                  payload: `API call succeeded after "${actionLabel}": ${successes
                    .map((c) => `${c.method} ${c.url} → ${c.status}`)
                    .join('; ')
                    .slice(0, 300)}`,
                  strength: 'strong',
                  auto: true,
                });
                vlog.log(
                  `\
  [MONITOR] API success: ${successes.length} call(s) — ${successes.map((c) => `${c.status}`).join(', ')}`,
                );
              }

              // --- Handled error detection (combines network + UI text) ---
              // If we got a handled 4xx plus a user-visible handled error toast,
              // capture it as execution_attempted (backend path reached) not success.
              const networkVerdict = classifyNetworkResult(newApiCalls);
              if (networkVerdict === 'functional_negative') {
                // Check recent toasts for handled error patterns
                // Re-read toasts quickly (postActionProbe may have already captured them)
                try {
                  const toastTexts: string[] = await page.evaluate(`
                (() => {
                  const sels = ['[role="alert"]', '[role="status"]', '[aria-live="polite"]', '[aria-live="assertive"]'];
                  const texts = new Set();
                  for (const sel of sels) {
                    try {
                      document.querySelectorAll(sel).forEach(el => {
                        const t = (el.textContent || '').trim();
                        if (t && t.length > 0 && t.length < 200) texts.add(t);
                      });
                    } catch {}
                  }
                  return [...texts].slice(0, 5);
                })()
              `);
                  const handledToast = toastTexts.find((t) => isHandledError(t));
                  if (handledToast) {
                    evidence.push({
                      type: 'api',
                      stage: 'execution_attempted',
                      claim_fragment: actionLabel,
                      location: page.url(),
                      payload: `\
Handled backend rejection observed after "${actionLabel}": "${handledToast.slice(0, 120)}"`,
                      strength: 'medium',
                      auto: true,
                    });
                    vlog.log(`  [MONITOR] Handled error toast captured: "${handledToast.slice(0, 60)}"`);
                  }
                } catch {
                  // Toast re-read failed — skip, postActionProbe already captured what it could
                }
              }
            } else {
              // No API calls fired after action button click — suspicious
              // Only emit as weak signal — some actions are purely client-side
              evidence.push({
                type: 'negative',
                stage: 'execution_attempted',
                claim_fragment: actionLabel,
                location: page.url(),
                payload: `No API calls detected after clicking "${actionLabel}"`,
                strength: 'weak',
                auto: true,
              });
              vlog.log(`  [MONITOR] No API calls after "${actionLabel}" — weak negative signal`);
            }
          }

          // --- Clipboard capture (FIX 4) ---
          // If we injected the clipboard hook before clicking, read the captured text.
          // If a non-empty string was captured, emit strong real_output_observed evidence.
          // If the captured string looks like a URL, open it in a new tab to verify.
          if (clickSucceeded && preClickLabel && isCopyAction(preClickLabel)) {
            const copiedText = await readCapturedClipboard(page, vlog);
            if (copiedText) {
              // Emit strong evidence — we observed real output (the copied string)
              evidence.push({
                type: 'ui',
                stage: 'real_output_observed',
                claim_fragment: preClickLabel,
                location: page.url(),
                payload: `Clipboard captured from "${preClickLabel}": ${copiedText.slice(0, 500)}`,
                strength: 'strong',
              });

              // If the copied string looks like a URL, open it in a new tab to verify
              // that it actually loads and shows real content (not a 404 or error).
              if (copiedText.startsWith('http')) {
                vlog.log(`  [CLIPBOARD_CAPTURED] copied URL detected, opening in new tab: ${copiedText.slice(0, 100)}`);
                try {
                  const tabResult = await executeOpenTab(context, { url: copiedText });
                  evidence.push({
                    type: 'ui',
                    stage: 'real_output_observed',
                    claim_fragment: `${preClickLabel} output URL`,
                    location: copiedText,
                    payload: `Opened copied URL: ${tabResult.text.slice(0, 400)}`,
                    strength: 'strong',
                  });
                } catch (err: any) {
                  vlog.log(`  [CLIPBOARD_CAPTURED] tab open failed: ${err.message}`);
                }
              }
            }
          }

          return clickResult;
        }

        case 'type_text': {
          // Log how the LLM targeted the input
          const typeRef = toolInput.ref as string | undefined;
          const typeRole = toolInput.role as string | undefined;
          const typeField = toolInput.field as string | undefined;
          if (typeRef) {
            const entry = refMap.get(typeRef);
            if (entry) {
              vlog.log(`  [type_text] ref ${typeRef} → ${entry.role} "${entry.name}" (nth=${entry.nth})`);
            } else {
              vlog.log(`  [type_text] ref ${typeRef} (NOT FOUND in current refMap — will attempt stale-ref recovery)`);
            }
          } else if (typeRole) {
            vlog.log(`  [type_text] role-based: ${typeRole} "${typeField}"`);
          } else {
            vlog.log(`  [type_text] field-based: "${typeField}" (no ref or role provided)`);
          }
          // Pass vlog so type_text can log REF_STALE_REFRESH events.
          // executeTypeText now returns updatedSnapshot when stale-ref recovery triggers a refresh.
          return await executeTypeText(page, toolInput, refMap, vlog);
        }

        case 'fill_form': {
          const fields = (toolInput.fields as any[]) || [];
          vlog.log(`  [fill_form] ${fields.length} field(s) to fill`);
          return await executeFillForm(page, toolInput, refMap, vlog);
        }

        case 'scroll_down':
          return await executeScrollDown(page);

        case 'goto_url': {
          const result = await executeGotoUrl(page, toolInput);
          const url = (toolInput.url as string) || page.url();
          pushAutoHttpEvidence('goto_url', url, result.text, evidence, vlog, siteHost);
          return result;
        }

        case 'read_page_text':
          return await executeReadPageText(page, toolInput);

        case 'http_request': {
          const result = await executeHttpRequest(toolInput);
          const url = (toolInput.url as string) || page.url();
          pushAutoHttpEvidence('http_request', url, result.text, evidence, vlog, siteHost);
          return result;
        }

        case 'fetch_token_address':
          return await executeFetchTokenAddress(toolInput);

        case 'run_javascript':
          return await executeRunJavascript(page, toolInput, vlog);

        case 'open_tab': {
          const result = await executeOpenTab(context, toolInput);
          const url = (toolInput.url as string) || page.url();
          pushAutoHttpEvidence('open_tab', url, result.text, evidence, vlog, siteHost);
          return result;
        }

        case 'dismiss_overlay':
          return await executeDismissOverlay(page);

        case 'report_evidence':
          return await executeReportEvidence(toolInput, evidence, vlog);

        // stop_investigation — agent explicitly signals it's done investigating.
        // Returns stopRequested=true so the investigator loop breaks cleanly.
        case 'stop_investigation': {
          const reason = (toolInput.reason as string) || 'no reason given';
          vlog.log(`  [stop_investigation] Agent requested stop: ${reason}`);
          return {
            text: 'Investigation stop acknowledged. The Judge will now evaluate your collected evidence.',
            stopRequested: true,
          };
        }

        // declare_external_platform — claim requires an external platform (Minecraft, Discord, etc.)
        // that the browser agent cannot access. Includes a premature-exit guard.
        // Returns stopRequested=true so the investigator loop breaks (same as stop_investigation).
        case 'declare_external_platform': {
          return executeDeclareExternalPlatform(toolInput, evidence, vlog, totalSteps ?? 0);
        }

        // declare_credential_blocked — claim requires a third-party API key/credential
        // (Helius, Alchemy, OpenAI) that the browser agent cannot provide.
        // Same guard + stop pattern as declare_external_platform.
        case 'declare_credential_blocked': {
          return executeDeclareCredentialBlocked(toolInput, evidence, vlog, totalSteps ?? 0);
        }

        // declare_budget_limited — claim requires more SOL than the session wallet has
        // available (e.g., mint fee exceeds remaining balance after token acquisition).
        // Same guard + stop pattern as declare_external_platform and declare_credential_blocked.
        case 'declare_budget_limited': {
          return executeDeclareBudgetLimited(toolInput, evidence, vlog, totalSteps ?? 0);
        }

        // declare_captcha_blocked — feature is behind auth gated by an unpassable CAPTCHA
        // (e.g. Cloudflare Turnstile). Same guard + stop pattern as the other declare tools.
        case 'declare_captcha_blocked': {
          return executeDeclareCaptchaBlocked(toolInput, evidence, vlog, totalSteps ?? 0);
        }

        // wait — pause to let async content finish rendering (streaming AI, animations).
        // Tracks cumulative wait time per claim to prevent abuse.
        // The investigator loop passes cumulativeWaitMs and updates it from waitedMs.
        case 'wait': {
          const { result, waitedMs } = await executeWait(toolInput, cumulativeWaitMs ?? 0, vlog);
          // Attach waitedMs to the result so the investigator loop can update its cumulative tracker.
          // We store it as a custom field — the investigator checks for it after dispatch.
          (result as ToolResult & { _waitedMs?: number })._waitedMs = waitedMs;
          return result;
        }

        case 'snapshot_interactive': {
          // Fresh snapshot requested — return full annotated YAML + updated refs.
          // The investigator loop picks up updatedSnapshot to refresh its state.
          vlog.log(`  [snapshot_interactive] Taking fresh aria snapshot`);
          const snapshotResult = await executeSnapshotInteractive(page);
          vlog.log(
            `\
  [snapshot_interactive] ${snapshotResult.updatedSnapshot.refs.size} interactive refs, \
hash=${snapshotResult.updatedSnapshot.hash}`,
          );
          return snapshotResult;
        }

        // --- Wallet tools (14-17) ---
        // These tools interact with the injected Phantom wallet mock and Solana network.
        // connect_wallet triggers the wallet connection flow on the current page.
        // get_wallet_balance queries SOL and scanned token balances via Solana RPC.
        // swap_tokens acquires tokens via Jupiter V6 aggregator (server-side, not browser).
        // verify_transaction confirms on-chain transaction outcomes with balance + account checks.

        case 'connect_wallet': {
          const connectRef = typeof toolInput.ref === 'string' ? toolInput.ref : undefined;
          vlog.log(`  [connect_wallet] Triggering wallet connect flow${connectRef ? ` (ref=${connectRef})` : ''}`);
          return await executeConnectWallet(page, evidence, vlog, refMap, connectRef);
        }

        case 'get_wallet_balance': {
          vlog.log(`  [get_wallet_balance] Querying wallet balance`);
          // If walletContext is not provided (undefined), default to null session + null token.
          // This makes the tool gracefully report "No wallet available" instead of crashing.
          return await executeGetWalletBalance(
            walletContext ?? {
              session: null,
              scannedTokenAddress: null,
              backendSpentLamports: 0,
              initialSnapshot: null,
            },
            vlog,
          );
        }

        case 'swap_tokens': {
          // Execute a Jupiter swap to acquire a specific token.
          // The handler checks the session budget, calls Jupiter V6 API, and updates
          // the cumulative spending tracker. Failures are returned as text (no retry).
          // Pass evidence array so budget rejections can emit artifacts (Fix #3).
          vlog.log(`  [swap_tokens] Executing Jupiter swap`);
          return await executeSwapTokens(
            toolInput,
            walletContext ?? {
              session: null,
              scannedTokenAddress: null,
              backendSpentLamports: 0,
              initialSnapshot: null,
            },
            evidence,
            vlog,
          );
        }

        case 'verify_transaction': {
          // Verify an on-chain transaction's outcome: check if it landed, inspect
          // balance changes, and optionally verify account existence + program ownership.
          // Called after swap_tokens or signAndSendTransaction to produce structured
          // on-chain proof for the Judge via report_evidence.
          vlog.log(`  [verify_transaction] Verifying transaction on-chain`);
          return await executeVerifyTransaction(
            toolInput,
            walletContext ?? {
              session: null,
              scannedTokenAddress: null,
              backendSpentLamports: 0,
              initialSnapshot: null,
            },
            vlog,
          );
        }

        // --- Email tools (23-24) ---
        // These tools interact with the AgentMail temporary email service.
        // get_temp_email returns the session's email address + password.
        // get_email_otp polls the inbox for OTP codes or magic links.

        case 'get_temp_email': {
          vlog.log(`  [get_temp_email] Retrieving temporary email credentials`);
          return executeGetEmail(emailContext);
        }

        case 'get_email_otp': {
          vlog.log(`  [get_email_otp] Waiting for verification code`);
          return await executeGetEmailOtp(toolInput, emailContext, vlog);
        }

        case 'enter_otp': {
          vlog.log(`  [enter_otp] Entering OTP code into page inputs`);
          return await executeEnterOtp(page, toolInput, vlog);
        }

        case 'upload_file': {
          // Upload a generated test image to a file input element.
          // Supports ref-based, selector-based, and auto-detect targeting.
          const uploadRef = toolInput.ref as string | undefined;
          const uploadSelector = toolInput.selector as string | undefined;
          if (uploadRef) {
            const entry = refMap.get(uploadRef);
            if (entry) {
              vlog.log(
                '  [upload_file] ref ' +
                  uploadRef +
                  ' -> ' +
                  entry.role +
                  ' "' +
                  entry.name +
                  '" (nth=' +
                  entry.nth +
                  ')',
              );
            } else {
              vlog.log('  [upload_file] ref ' + uploadRef + ' (NOT FOUND — will attempt stale-ref recovery)');
            }
          } else if (uploadSelector) {
            vlog.log('  [upload_file] selector-based: "' + uploadSelector + '"');
          } else {
            vlog.log('  [upload_file] auto-detect mode (no ref or selector)');
          }

          const uploadResult = await executeUploadFile(page, toolInput, refMap, vlog);

          // Auto-emit execution_attempted evidence when upload succeeds.
          // A successful upload means the site accepted the file — strong signal
          // that the upload workflow is real (not a larp).
          if (uploadResult.text.startsWith('Uploaded')) {
            const uploadTarget = uploadRef || uploadSelector || 'auto-detected file input';
            pushEvidenceOnce(evidence, {
              type: 'ui',
              stage: 'execution_attempted',
              claim_fragment: 'file upload',
              location: page.url(),
              payload: 'Image uploaded via ' + uploadTarget + ': ' + uploadResult.text,
              strength: 'medium',
              auto: true,
            });
            vlog.log('  [AUTO_EVIDENCE] upload_file -> execution_attempted');
          }

          return uploadResult;
        }

        default:
          return { text: `Unknown tool: ${toolName}` };
      }
    })(); // End of tool dispatch IIFE

    // ---- Post-tool drain check (Phase 8) ----
    // After any tool that can trigger on-chain activity, check if the site
    // drained the wallet. Only runs when wallet is active and funded.
    // Uses dynamic import for wallet-drain to avoid circular import:
    // executeTool.ts → wallet/ barrel → wallet-drain.ts → executeTool.ts.
    // The drain report is returned on the ToolResult object (via the new
    // drainReport field) rather than stashed on walletContext. This avoids
    // the data race that would occur with a shared walletContext across
    // parallel claim runs.
    if (TRANSACTION_TOOLS.has(toolName) && walletContext?.session?.funded && walletContext?.initialSnapshot) {
      try {
        const { checkForDrain } = await import('../wallet/wallet-drain');
        // Pass primitive params to avoid circular import
        // (executeTool → wallet/ → wallet-drain → executeTool).
        const drainResult = await checkForDrain(
          walletContext.session.sessionAddress,
          walletContext.backendSpentLamports,
          page,
          walletContext.initialSnapshot,
          toolName,
        );
        if (drainResult.drained) {
          return {
            text:
              `DRAIN DETECTED: Unauthorized balance decrease of ` +
              `${drainResult.report!.amountDrainedLamports} lamports detected after ${toolName}. ` +
              `Investigation aborted immediately.`,
            drainDetected: true,
            drainReport: drainResult.report, // Carry drain report on the ToolResult for the caller to read
          };
        }
      } catch (err: any) {
        // Drain check failure is non-fatal — log but don't block the investigation.
        // Next tool call will retry the check.
        console.error(`[Drain] Check failed after ${toolName}: ${err.message}`);
      }
    }

    return toolResult;
  } catch (err: any) {
    // Safety net: log the crash and return a graceful error instead of crashing the run.
    // This prevents a single malformed tool input from killing a $0.50+ verification.
    vlog.log(`  [TOOL_CRASH] ${toolName}: ${err.message}`);
    return { text: `Tool crash (${toolName}): ${err.message}` };
  }
}
