// ============================================
// tools/runJavascript.ts — Execute JS in the page context
// ============================================
// READ-ONLY by default — DOM inspection, localStorage reads, computed styles,
// checking route tables, inspecting JS bundles. For write operations (setting
// form values), the caller must provide write_reason.

import { Page } from "playwright";

// Logger for auto-logging JS execution
import { VerifyLogger } from "../logger";

// Execute the "run_javascript" tool — execute JavaScript in the page context.
export async function executeRunJavascript(
  page: Page,
  toolInput: Record<string, unknown>,
  vlog: VerifyLogger,
): Promise<{ text: string; guidanceRequested: boolean }> {
  const code = toolInput.code as string;
  const writeReason = toolInput.write_reason as string | undefined;

  // Guard: LLMs occasionally omit the code parameter or pass an empty object.
  // Without this check, the dangerous-string filter below would crash on undefined.
  if (!code || typeof code !== "string" || code.trim().length === 0) {
    return {
      text: "Error: 'code' parameter is required and must be a non-empty string.",
      guidanceRequested: false,
    };
  }

  // Security: block dangerous operations
  const dangerous = ["document.cookie", "fetch(", "XMLHttpRequest", "eval(", "Function("];
  if (!writeReason && dangerous.some((d) => code.includes(d))) {
    return {
      text: `Blocked: code contains potentially dangerous operations (${dangerous.filter((d) => code.includes(d)).join(", ")}). Provide write_reason to override for non-dangerous writes.`,
      guidanceRequested: false,
    };
  }

  try {
    const result = await page.evaluate(code);
    const resultStr = typeof result === "string" ? result : JSON.stringify(result, null, 2);
    const truncated = (resultStr || "undefined").slice(0, 4000);

    // Auto-log JS execution as evidence
    vlog.log(`  [run_javascript] ${writeReason ? `WRITE (${writeReason})` : "READ"}`);
    vlog.log(`  Code: ${code.slice(0, 200)}${code.length > 200 ? "..." : ""}`);
    vlog.log(`  Result: ${truncated.slice(0, 200)}${truncated.length > 200 ? "..." : ""}`);

    return { text: truncated, guidanceRequested: false };
  } catch (err: any) {
    return { text: `JavaScript error: ${err.message}`, guidanceRequested: false };
  }
}
