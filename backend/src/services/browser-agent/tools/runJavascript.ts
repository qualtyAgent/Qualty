// ============================================
// tools/runJavascript.ts — Execute JS in the page context
// ============================================
// READ-ONLY by default — DOM inspection, localStorage reads, computed styles,
// checking route tables, inspecting JS bundles. For write operations (setting
// form values), the caller must provide write_reason.

import { Page } from 'playwright';

import { VLog } from '../logger';

// Execute the "run_javascript" tool — execute JavaScript in the page context.
export async function executeRunJavascript(
  page: Page,
  toolInput: Record<string, unknown>,
  vlog: VLog,
): Promise<{ text: string; guidanceRequested: boolean }> {
  const code = toolInput.code as string;
  const writeReason = toolInput.write_reason as string | undefined;

  // Guard: LLMs occasionally omit the code parameter or pass an empty object.
  // Without this check, the dangerous-string filter below would crash on undefined.
  if (!code || typeof code !== 'string' || code.trim().length === 0) {
    return {
      text: "Error: 'code' parameter is required and must be a non-empty string.",
      guidanceRequested: false,
    };
  }

  // Security: block dangerous operations
  const dangerous = ['document.cookie', 'fetch(', 'XMLHttpRequest', 'eval(', 'Function('];
  if (!writeReason && dangerous.some((d) => code.includes(d))) {
    return {
      text: `\
Blocked: code contains potentially dangerous operations (${dangerous.filter((d) => code.includes(d)).join(', ')}). \
Provide write_reason to override for non-dangerous writes.`,
      guidanceRequested: false,
    };
  }

  try {
    const result = await page.evaluate(code);
    const resultStr = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
    const truncated = (resultStr || 'undefined').slice(0, 4000);

    // Auto-log JS execution as evidence
    vlog.log(`  [run_javascript] ${writeReason ? `WRITE (${writeReason})` : 'READ'}`);
    vlog.log(`  Code: ${code.slice(0, 200)}${code.length > 200 ? '...' : ''}`);
    vlog.log(`  Result: ${truncated.slice(0, 200)}${truncated.length > 200 ? '...' : ''}`);

    return { text: truncated, guidanceRequested: false };
  } catch (err: any) {
    // Auto-recover: LLM frequently uses top-level `return` despite instructions.
    // `page.evaluate()` treats code as an expression where `return` is illegal.
    // Wrapping in an async IIFE makes `return` valid (it's now inside a function body).
    // async wrapper is harmless for sync code and handles cases where LLM uses await.
    if (err.message?.includes('Illegal return statement')) {
      try {
        const result = await page.evaluate(`(async () => { ${code} })()`);
        const resultStr = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
        const truncated = (resultStr || 'undefined').slice(0, 4000);

        vlog.log(`  [run_javascript] ${writeReason ? `WRITE (${writeReason})` : 'READ'} (auto-wrapped IIFE)`);
        vlog.log(`  Code: ${code.slice(0, 200)}${code.length > 200 ? '...' : ''}`);
        vlog.log(`  Result: ${truncated.slice(0, 200)}${truncated.length > 200 ? '...' : ''}`);

        return { text: truncated, guidanceRequested: false };
      } catch (retryErr: any) {
        return { text: `JavaScript error: ${retryErr.message}`, guidanceRequested: false };
      }
    }
    return { text: `JavaScript error: ${err.message}`, guidanceRequested: false };
  }
}
