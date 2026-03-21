// ============================================
// tools/enterOtp.ts — enter_otp tool handler
// ============================================
// Types an OTP code into the page's verification inputs using Playwright's
// keyboard API. Works across single-input and multi-input OTP layouts
// because real keypress events trigger React/Vue state updates and
// auto-advance focus management built into the site.

import { Page } from 'playwright';

import { VLog } from '../logger';
import type { ToolResult } from './executeTool';

/**
 * Heuristic DOM scan: find OTP input(s) and focus the first one.
 *
 * Strategies (tried in order):
 * 1. `autocomplete="one-time-code"` — HTML standard attribute
 * 2. Multiple `maxlength=1` inputs in a group — classic 6-box OTP pattern
 * 3. `inputmode="numeric"` inputs — mobile-optimized OTP fields
 * 4. Input near verification/OTP/code text — contextual keyword match
 * 5. Currently focused input — site already set focus after requesting code
 */
const FIND_AND_FOCUS_OTP_JS = `
(() => {
  const isVisible = (el) => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 &&
           style.display !== 'none' && style.visibility !== 'hidden' &&
           style.opacity !== '0';
  };

  const otcInputs = [...document.querySelectorAll('input[autocomplete="one-time-code"]')]
    .filter(isVisible);
  if (otcInputs.length > 0) {
    otcInputs[0].focus();
    return { found: otcInputs.length, strategy: 'autocomplete-otc' };
  }

  const ml1Inputs = [...document.querySelectorAll('input[maxlength="1"]')]
    .filter(el => isVisible(el) && ['text', 'tel', 'number', ''].includes(el.type));
  if (ml1Inputs.length >= 4 && ml1Inputs.length <= 8) {
    ml1Inputs[0].focus();
    return { found: ml1Inputs.length, strategy: 'maxlength-1-group' };
  }

  const numericInputs = [...document.querySelectorAll('input[inputmode="numeric"]')]
    .filter(isVisible);
  if (numericInputs.length > 0) {
    const digitGroup = numericInputs.filter(el => el.maxLength === 1);
    if (digitGroup.length >= 4) {
      digitGroup[0].focus();
      return { found: digitGroup.length, strategy: 'numeric-digit-group' };
    }
    numericInputs[0].focus();
    return { found: 1, strategy: 'numeric-single' };
  }

  const otpKeywords = /verif|otp|code|pin|digit/i;
  const allInputs = [...document.querySelectorAll(
    'input[type="text"], input[type="tel"], input[type="number"], input:not([type])'
  )].filter(isVisible);
  for (const input of allInputs) {
    const context = (input.placeholder || '') + ' ' +
      (input.getAttribute('aria-label') || '') + ' ' +
      (input.parentElement?.textContent?.slice(0, 200) || '');
    if (otpKeywords.test(context)) {
      input.focus();
      return { found: 1, strategy: 'keyword-context' };
    }
  }

  const active = document.activeElement;
  if (active && active.tagName === 'INPUT' &&
      ['text', 'tel', 'number', ''].includes(active.type) && isVisible(active)) {
    return { found: 1, strategy: 'already-focused' };
  }

  return { found: 0, strategy: 'none' };
})()
`;

/** Check post-entry page state: is there a verify/submit button ready to click? */
const POST_ENTRY_STATE_JS = `
(() => {
  const buttons = [...document.querySelectorAll('button, input[type="submit"]')];
  const verifyBtn = buttons.find(b => {
    const text = (b.textContent || b.value || '').toLowerCase();
    return /verif|submit|confirm|sign.in|continue|next/.test(text) &&
      b.getBoundingClientRect().width > 0;
  });
  return {
    verifyButtonText: verifyBtn
      ? (verifyBtn.textContent || verifyBtn.value || '').trim().slice(0, 60)
      : null,
    verifyButtonDisabled: verifyBtn
      ? (verifyBtn.disabled || verifyBtn.getAttribute('aria-disabled') === 'true')
      : null,
  };
})()
`;

export const executeEnterOtp = async (
  page: Page,
  toolInput: Record<string, unknown>,
  vlog: VLog,
): Promise<ToolResult> => {
  const code = (toolInput.code as string)?.trim();
  if (!code) {
    return { text: 'Error: "code" parameter is required. Pass the OTP code to enter.' };
  }

  if (!/^\d{4,8}$/.test(code)) {
    return { text: `Error: OTP code must be 4-8 digits. Got: "${code}"` };
  }

  const scanResult = (await page.evaluate(FIND_AND_FOCUS_OTP_JS)) as {
    found: number;
    strategy: string;
  };

  vlog.log(`  [enter_otp] Scan: found=${scanResult.found} strategy=${scanResult.strategy}`);

  if (scanResult.found === 0) {
    return {
      text:
        'Could not find OTP input fields on the page. ' +
        'Try snapshot_interactive to see the current state, then use type_text ' +
        'or run_javascript to target the input directly.',
    };
  }

  // Clear existing value, then type digit by digit.
  // Real keypress events trigger React/Vue state updates and auto-advance focus.
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await page.keyboard.type(code, { delay: 50 });

  // Let the site process all digits + potential auto-submit
  await page.waitForTimeout(500);

  const postState = (await page.evaluate(POST_ENTRY_STATE_JS)) as {
    verifyButtonText: string | null;
    verifyButtonDisabled: boolean | null;
  };

  const btnLog = postState.verifyButtonText
    ? `"${postState.verifyButtonText}" disabled=${postState.verifyButtonDisabled}`
    : 'none';
  vlog.log(`  [enter_otp] Post-entry: verifyBtn=${btnLog}`);

  let resultText = `OTP "${code}" entered (${scanResult.strategy}, ${scanResult.found} input(s)). `;

  if (postState.verifyButtonText && !postState.verifyButtonDisabled) {
    resultText += `Click "${postState.verifyButtonText}" to complete verification.`;
  } else if (postState.verifyButtonText && postState.verifyButtonDisabled) {
    resultText +=
      `"${postState.verifyButtonText}" is disabled — the code may be wrong ` +
      `or the form needs more input. Take a snapshot to check.`;
  } else {
    resultText += `No verify button detected — the site may auto-submit. Take a snapshot to check.`;
  }

  return { text: resultText };
};
