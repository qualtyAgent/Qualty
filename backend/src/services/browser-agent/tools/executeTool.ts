// ============================================
// tools/executeTool.ts — Tool execution dispatcher
// ============================================
// Routes the Investigator's chosen tool to the correct handler.
// Returns the tool result text, whether guidance was requested,
// and optionally an updated SnapshotResult (from snapshot_interactive).

import { BrowserContext, Page } from 'playwright';

import { VLog } from '../logger';
import { EvidenceArtifact, RefEntry, SnapshotResult } from '../types';
import { classifyNetworkResult, isCrashError, isHandledError, PageMonitors } from '../utils/pageMonitors';
import { executeClick } from './click';
import { classifyClientErrorStatus, partitionClientErrors } from './clientErrorPolicy';
import { injectClipboardHook, isCopyAction, readCapturedClipboard } from './clipboardHook';
import { executeDismissOverlay } from './dismissOverlay';
import { executeFetchTokenAddress } from './fetchTokenAddress';
import { executeGotoUrl } from './gotoUrl';
import { executeHttpRequest } from './httpRequest';
import { executeOpenTab } from './openTab';
import { isActionLabel, runPostActionProbe } from './postActionProbe';
import { executeReadPageText } from './readPageText';
import { executeReportEvidence } from './reportEvidence';
import { executeRequestGuidance } from './requestGuidance';
import { executeRunJavascript } from './runJavascript';
import { executeScrollDown } from './scrollDown';
import { executeSnapshotInteractive } from './snapshotInteractive';
import { executeTypeText } from './typeText';

// Tool result type — includes optional updatedSnapshot for snapshot_interactive.
// When present, the investigator loop should update its current refs and hash.
export interface ToolResult {
  text: string;
  guidanceRequested: boolean;
  updatedSnapshot?: SnapshotResult; // Only set by snapshot_interactive tool
}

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

function pushAutoHttpEvidence(
  source: 'http_request' | 'open_tab' | 'goto_url',
  url: string,
  resultText: string,
  evidence: EvidenceArtifact[],
  vlog: VLog,
): void {
  const status = parseHttpStatus(resultText);
  if (!status) return;

  const location = url;
  const fragment = `${source} ${summarizeUrl(url)}`;

  if (status === 404) {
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
): Promise<ToolResult> {
  // Global safety net: catch any unexpected crash from tool handlers.
  // LLMs occasionally pass malformed inputs that individual handlers don't guard against.
  // Without this, an unhandled error kills the entire claim verification mid-run.
  try {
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

      case 'scroll_down':
        return await executeScrollDown(page);

      case 'goto_url': {
        const result = await executeGotoUrl(page, toolInput);
        const url = (toolInput.url as string) || page.url();
        pushAutoHttpEvidence('goto_url', url, result.text, evidence, vlog);
        return result;
      }

      case 'read_page_text':
        return await executeReadPageText(page, toolInput);

      case 'http_request': {
        const result = await executeHttpRequest(toolInput);
        const url = (toolInput.url as string) || page.url();
        pushAutoHttpEvidence('http_request', url, result.text, evidence, vlog);
        return result;
      }

      case 'fetch_token_address':
        return await executeFetchTokenAddress(toolInput);

      case 'run_javascript':
        return await executeRunJavascript(page, toolInput, vlog);

      case 'open_tab': {
        const result = await executeOpenTab(context, toolInput);
        const url = (toolInput.url as string) || page.url();
        pushAutoHttpEvidence('open_tab', url, result.text, evidence, vlog);
        return result;
      }

      case 'dismiss_overlay':
        return await executeDismissOverlay(page);

      case 'report_evidence':
        return await executeReportEvidence(toolInput, evidence, vlog);

      case 'request_guidance':
        return await executeRequestGuidance(toolInput, vlog);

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

      default:
        return { text: `Unknown tool: ${toolName}`, guidanceRequested: false };
    }
  } catch (err: any) {
    // Safety net: log the crash and return a graceful error instead of crashing the run.
    // This prevents a single malformed tool input from killing a $0.50+ verification.
    vlog.log(`  [TOOL_CRASH] ${toolName}: ${err.message}`);
    return { text: `Tool crash (${toolName}): ${err.message}`, guidanceRequested: false };
  }
}
