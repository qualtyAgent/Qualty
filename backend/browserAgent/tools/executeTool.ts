// ============================================
// tools/executeTool.ts — Tool execution dispatcher
// ============================================
// Routes the Investigator's chosen tool to the correct handler.
// Returns the tool result text, whether guidance was requested,
// and optionally an updated SnapshotResult (from snapshot_interactive).

import { Page, BrowserContext } from "playwright";

// Types and logger
import { EvidenceArtifact, RefEntry, SnapshotResult } from "../types";
import { VerifyLogger } from "../logger";

// Individual tool handlers
import { executeClick } from "./click";
import { executeTypeText } from "./typeText";
import { executeScrollDown } from "./scrollDown";
import { executeGotoUrl } from "./gotoUrl";
import { executeReadPageText } from "./readPageText";
import { executeHttpRequest } from "./httpRequest";
import { executeRunJavascript } from "./runJavascript";
import { executeOpenTab } from "./openTab";
import { executeDismissOverlay } from "./dismissOverlay";
import { executeReportEvidence } from "./reportEvidence";
import { executeRequestGuidance } from "./requestGuidance";
import { executeSnapshotInteractive } from "./snapshotInteractive";

// Post-action probe — runs deterministic checks after clicking action buttons
// (Set, Save, Submit, Generate, Create, Copy, Export, Connect, Start)
import { isActionLabel, runPostActionProbe } from "./postActionProbe";

// Clipboard hook — intercepts navigator.clipboard.writeText for Copy buttons
// so we can capture the copied string without needing clipboard read permissions
import { isCopyAction, injectClipboardHook, readCapturedClipboard } from "./clipboardHook";

// Ambient page monitors — passive console error + network request tracking.
// After action button clicks, we check for new errors and API activity.
import { PageMonitors, isCrashError, isHandledError, classifyNetworkResult } from "../utils/pageMonitors";

// Tool result type — includes optional updatedSnapshot for snapshot_interactive.
// When present, the investigator loop should update its current refs and hash.
export interface ToolResult {
  text: string;
  guidanceRequested: boolean;
  updatedSnapshot?: SnapshotResult; // Only set by snapshot_interactive tool
}

export async function executeTool(
  page: Page,
  context: BrowserContext,
  toolName: string,
  toolInput: Record<string, unknown>,
  evidence: EvidenceArtifact[],
  refMap: Map<string, RefEntry>,
  vlog: VerifyLogger,
  monitors?: PageMonitors, // Ambient console + network monitors (optional — not available in Opus mini-loop)
): Promise<ToolResult> {
  // Global safety net: catch any unexpected crash from tool handlers.
  // LLMs occasionally pass malformed inputs that individual handlers don't guard against.
  // Without this, an unhandled error kills the entire claim verification mid-run.
  try {
    switch (toolName) {
      case "click": {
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
        const preClickLabel = clickRef && refMap.has(clickRef) ? refMap.get(clickRef)!.name : clickText || "";
        if (preClickLabel && isCopyAction(preClickLabel)) {
          await injectClipboardHook(page, vlog);
        }

        // Pass vlog so click can log REF_STALE_REFRESH events.
        // executeClick now returns updatedSnapshot when stale-ref recovery triggers a refresh.
        const clickResult = await executeClick(page, toolInput, refMap, vlog);
        // Log whether the click succeeded and which strategy worked
        if (clickRef && clickResult.text.includes("→")) {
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
        const clickSucceeded = clickResult.text.startsWith("Clicked");
        // Determine the action label from the resolved entry name, role+text, or plain text.
        // Check both original refMap and any refreshed snapshot from stale-ref recovery.
        const resolvedRefMap = clickResult.updatedSnapshot?.refs ?? refMap;
        const actionLabel =
          clickRef && resolvedRefMap.has(clickRef) ? resolvedRefMap.get(clickRef)!.name : clickText || "";
        if (clickSucceeded && actionLabel && isActionLabel(actionLabel)) {
          await runPostActionProbe(page, evidence, urlBeforeClick, actionLabel, vlog);
        }

        // --- Ambient monitor analysis (after action button clicks) ---
        // If monitors are attached and this was an action button click, check what
        // happened at the console + network level. This catches:
        // - JS crashes after clicking (TypeError, etc.) → negative evidence
        // - API calls that succeeded (2xx) → strong positive evidence
        // - API calls with client errors (4xx "not found") → still positive (backend works!)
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
              type: "negative",
              stage: "execution_attempted",
              claim_fragment: actionLabel,
              location: page.url(),
              payload: `JS crash after "${actionLabel}": ${crashErrors
                .map((e) => e.text)
                .join("; ")
                .slice(0, 300)}`,
              strength: "medium",
            });
            vlog.log(`  [MONITOR] ${crashErrors.length} crash error(s) after "${actionLabel}"`);
          }

          // --- Network activity classification ---
          if (newApiCalls.length > 0) {
            const serverErrors = newApiCalls.filter((c) => c.status >= 500);
            const clientErrors = newApiCalls.filter((c) => c.status >= 400 && c.status < 500);
            const successes = newApiCalls.filter((c) => c.status >= 200 && c.status < 400);

            if (serverErrors.length > 0) {
              // 5xx = server is crashing — broken, not larp
              evidence.push({
                type: "negative",
                stage: "execution_attempted",
                claim_fragment: actionLabel,
                location: page.url(),
                payload: `Server error after "${actionLabel}": ${serverErrors
                  .map((c) => `${c.method} ${c.url} → ${c.status}`)
                  .join("; ")
                  .slice(0, 300)}`,
                strength: "medium",
              });
              vlog.log(`  [MONITOR] Server error(s): ${serverErrors.map((c) => `${c.status}`).join(", ")}`);
            }
            if (clientErrors.length > 0) {
              // 4xx = backend exists and validated input — POSITIVE evidence!
              // "Not found", "Invalid input", "Insufficient balance" = feature works.
              evidence.push({
                type: "api",
                stage: "execution_succeeded",
                claim_fragment: actionLabel,
                location: page.url(),
                payload: `Backend validated input after "${actionLabel}": ${clientErrors
                  .map((c) => `${c.method} ${c.url} → ${c.status}`)
                  .join("; ")
                  .slice(0, 300)}`,
                strength: "strong",
              });
              vlog.log(
                `  [MONITOR] Backend validation (4xx): ${clientErrors.map((c) => `${c.status}`).join(", ")} — positive evidence`,
              );
            }
            if (successes.length > 0) {
              // 2xx/3xx = API call succeeded — strong positive
              evidence.push({
                type: "api",
                stage: "execution_succeeded",
                claim_fragment: actionLabel,
                location: page.url(),
                payload: `API call succeeded after "${actionLabel}": ${successes
                  .map((c) => `${c.method} ${c.url} → ${c.status}`)
                  .join("; ")
                  .slice(0, 300)}`,
                strength: "strong",
              });
              vlog.log(
                `  [MONITOR] API success: ${successes.length} call(s) — ${successes.map((c) => `${c.status}`).join(", ")}`,
              );
            }

            // --- Handled error detection (combines network + UI text) ---
            // If we got a 4xx AND the post-action probe detected a toast with a handled
            // error message ("not found", "invalid", etc.), that's extra confirmation
            // the feature is functional — the backend correctly rejected the input.
            const networkVerdict = classifyNetworkResult(newApiCalls);
            if (networkVerdict === "functional_negative" || networkVerdict === "functional") {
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
                    type: "api",
                    stage: "execution_succeeded",
                    claim_fragment: actionLabel,
                    location: page.url(),
                    payload: `Feature "${actionLabel}" is functional — backend returned handled response: "${handledToast.slice(0, 120)}"`,
                    strength: "strong",
                  });
                  vlog.log(`  [MONITOR] Handled error toast: "${handledToast.slice(0, 60)}" — feature is functional`);
                }
              } catch {
                // Toast re-read failed — skip, postActionProbe already captured what it could
              }
            }
          } else {
            // No API calls fired after action button click — suspicious
            // Only emit as weak signal — some actions are purely client-side
            evidence.push({
              type: "negative",
              stage: "execution_attempted",
              claim_fragment: actionLabel,
              location: page.url(),
              payload: `No API calls detected after clicking "${actionLabel}"`,
              strength: "weak",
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
              type: "ui",
              stage: "real_output_observed",
              claim_fragment: preClickLabel,
              location: page.url(),
              payload: `Clipboard captured from "${preClickLabel}": ${copiedText.slice(0, 500)}`,
              strength: "strong",
            });

            // If the copied string looks like a URL, open it in a new tab to verify
            // that it actually loads and shows real content (not a 404 or error).
            if (copiedText.startsWith("http")) {
              vlog.log(`  [CLIPBOARD_CAPTURED] copied URL detected, opening in new tab: ${copiedText.slice(0, 100)}`);
              try {
                const tabResult = await executeOpenTab(context, { url: copiedText });
                evidence.push({
                  type: "ui",
                  stage: "real_output_observed",
                  claim_fragment: `${preClickLabel} output URL`,
                  location: copiedText,
                  payload: `Opened copied URL: ${tabResult.text.slice(0, 400)}`,
                  strength: "strong",
                });
              } catch (err: any) {
                vlog.log(`  [CLIPBOARD_CAPTURED] tab open failed: ${err.message}`);
              }
            }
          }
        }

        return clickResult;
      }

      case "type_text": {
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

      case "scroll_down":
        return await executeScrollDown(page);

      case "goto_url":
        return await executeGotoUrl(page, toolInput);

      case "read_page_text":
        return await executeReadPageText(page, toolInput);

      case "http_request":
        return await executeHttpRequest(toolInput);

      case "run_javascript":
        return await executeRunJavascript(page, toolInput, vlog);

      case "open_tab":
        return await executeOpenTab(context, toolInput);

      case "dismiss_overlay":
        return await executeDismissOverlay(page);

      case "report_evidence":
        return await executeReportEvidence(toolInput, evidence, vlog);

      case "request_guidance":
        return await executeRequestGuidance(toolInput, vlog);

      case "snapshot_interactive": {
        // Fresh snapshot requested — return full annotated YAML + updated refs.
        // The investigator loop picks up updatedSnapshot to refresh its state.
        vlog.log(`  [snapshot_interactive] Taking fresh aria snapshot`);
        const snapshotResult = await executeSnapshotInteractive(page);
        vlog.log(
          `  [snapshot_interactive] ${snapshotResult.updatedSnapshot.refs.size} interactive refs, hash=${snapshotResult.updatedSnapshot.hash}`,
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
