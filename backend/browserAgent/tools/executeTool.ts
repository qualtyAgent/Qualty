// ============================================
// tools/executeTool.ts — Tool execution dispatcher
// ============================================
// Routes the Investigator's chosen tool to the correct handler.
// Returns the tool result text and whether guidance was requested.

import { Page, BrowserContext } from "playwright";

// Types and logger
import { EvidenceArtifact } from "../types";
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

export async function executeTool(
  page: Page,
  context: BrowserContext,
  toolName: string,
  toolInput: Record<string, unknown>,
  evidence: EvidenceArtifact[],
  vlog: VerifyLogger,
): Promise<{ text: string; guidanceRequested: boolean }> {
  switch (toolName) {
    case "click": {
      // Log whether the LLM provided a role from the aria snapshot
      const clickRole = toolInput.role as string | undefined;
      const clickText = toolInput.text as string;
      if (clickRole) {
        vlog.log(`  [click] role-based: ${clickRole} "${clickText}"`);
      } else {
        vlog.log(`  [click] text-based: "${clickText}" (no role provided)`);
      }
      const clickResult = await executeClick(page, toolInput);
      // Log whether the click succeeded or fell back to text-based
      if (clickRole && clickResult.text.startsWith(`Clicked ${clickRole}`)) {
        vlog.log(`  [click] ✓ role-based hit`);
      } else if (clickRole && clickResult.text.startsWith(`Clicked "`)) {
        vlog.log(`  [click] role-based miss → text-based fallback succeeded`);
      }
      return clickResult;
    }

    case "type_text": {
      // Log whether the LLM provided a role from the aria snapshot
      const typeRole = toolInput.role as string | undefined;
      const typeField = toolInput.field as string;
      if (typeRole) {
        vlog.log(`  [type_text] role-based: ${typeRole} "${typeField}"`);
      } else {
        vlog.log(`  [type_text] field-based: "${typeField}" (no role provided)`);
      }
      return executeTypeText(page, toolInput);
    }

    case "scroll_down":
      return executeScrollDown(page);

    case "goto_url":
      return executeGotoUrl(page, toolInput);

    case "read_page_text":
      return executeReadPageText(page, toolInput);

    case "http_request":
      return executeHttpRequest(toolInput);

    case "run_javascript":
      return executeRunJavascript(page, toolInput, vlog);

    case "open_tab":
      return executeOpenTab(context, toolInput);

    case "dismiss_overlay":
      return executeDismissOverlay(page);

    case "report_evidence":
      return executeReportEvidence(toolInput, evidence, vlog);

    case "request_guidance":
      return executeRequestGuidance(toolInput, vlog);

    default:
      return { text: `Unknown tool: ${toolName}`, guidanceRequested: false };
  }
}
