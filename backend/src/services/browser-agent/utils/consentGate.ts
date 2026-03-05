// ============================================
// utils/consentGate.ts — Terms/consent modal fast-path detector
// ============================================
// Detects the common gate:
//   1) Terms/consent checkbox (or switch) must be toggled
//   2) Primary CTA (e.g. "I'm ready to play") is disabled until checked
//
// This is intentionally conservative: it only triggers when both a consent signal
// and a disabled action CTA are present.

import { Page } from 'playwright';

import { VLog } from '../logger';
import { SnapshotResult } from '../types';

export interface ConsentGateDetection {
  detected: boolean;
  checkboxRef: string | null;
  checkboxLabel: string;
  ctaRef: string | null;
  ctaLabel: string;
  requiresDomFallback: boolean;
}

interface ConsentProbeResult {
  disabledLabels: string[];
  hasTermsText: boolean;
}

const TERMS_CHECKBOX_PATTERN = /terms|conditions|agree|accept|consent|policy|disclaimer|over\s*18|18\+|years?\s*old/i;
const CTA_PATTERN = /i'?m\s*ready\s*to\s*play|ready\s*to\s*play|start|continue|proceed|enter|play/i;
const TERMS_PAGE_TEXT_PATTERN = /terms\s*(and|&)\s*conditions|agree\s*to\s*(the\s*)?terms|over\s*18|years?\s*old/i;

export async function detectConsentGate(
  page: Page,
  snapshot: SnapshotResult | null,
  vlog: VLog,
): Promise<ConsentGateDetection> {
  const noGate: ConsentGateDetection = {
    detected: false,
    checkboxRef: null,
    checkboxLabel: '',
    ctaRef: null,
    ctaLabel: '',
    requiresDomFallback: false,
  };

  if (!snapshot) return noGate;

  const checkboxCandidates = snapshot.compactJSON.filter((el) => el.role === 'checkbox' || el.role === 'switch');

  const labeledCheckbox = checkboxCandidates.find((el) => TERMS_CHECKBOX_PATTERN.test(el.name || ''));

  let probeResult: ConsentProbeResult | null = null;
  try {
    probeResult = (await page.evaluate(`
(() => {
  const buttons = Array.from(document.querySelectorAll("button"));
  const disabledLabels = [];
  for (const btn of buttons) {
    const label = (btn.textContent || btn.getAttribute("aria-label") || "").trim();
    const disabled = btn.disabled || btn.getAttribute("aria-disabled") === "true";
    if (disabled && label.length > 0 && label.length < 120) {
      disabledLabels.push(label);
    }
  }
  const bodyText = (document.body?.innerText || "").slice(0, 20000);
  const hasTermsText = ${TERMS_PAGE_TEXT_PATTERN}.test(bodyText);
  return { disabledLabels, hasTermsText };
})()
    `)) as ConsentProbeResult;
  } catch {
    probeResult = null;
  }

  if (!probeResult) return noGate;

  let buttonLabels: string[] = [];
  try {
    buttonLabels = (await page.evaluate(`
(() => {
  const buttons = Array.from(document.querySelectorAll("button, [role='button']"));
  const labels = [];
  for (const btn of buttons) {
    const label = (btn.textContent || btn.getAttribute("aria-label") || "").trim();
    if (label.length > 0 && label.length < 120) labels.push(label);
  }
  return labels;
})()
    `)) as string[];
  } catch {
    buttonLabels = [];
  }

  const matchingDisabledCtaLabels = probeResult.disabledLabels.filter((label: string) => CTA_PATTERN.test(label));
  const matchingAnyCtaLabels = buttonLabels.filter((label: string) => CTA_PATTERN.test(label));
  const ctaLabel = matchingDisabledCtaLabels[0] ?? matchingAnyCtaLabels[0] ?? '';
  if (!ctaLabel) return noGate;

  // Consent signal must exist: either checkbox label indicates terms, or page text does.
  const hasConsentSignal = !!labeledCheckbox || probeResult.hasTermsText;
  if (!hasConsentSignal) return noGate;

  const checkbox = labeledCheckbox ?? checkboxCandidates[0];
  const ctaRef =
    snapshot.compactJSON.find(
      (el) => el.role === 'button' && ctaLabel && el.name.toLowerCase().includes(ctaLabel.toLowerCase()),
    )?.ref ?? null;
  const requiresDomFallback = !checkbox;

  vlog.log(
    `[CONSENT_GATE] detected checkbox=${checkbox?.ref ?? 'none'} ("${checkbox?.name || 'unnamed'}") ` +
      `cta="${ctaLabel}" ref=${ctaRef ?? 'none'} fallback=${requiresDomFallback}`,
  );

  return {
    detected: true,
    checkboxRef: checkbox?.ref ?? null,
    checkboxLabel: checkbox?.name || 'consent checkbox',
    ctaRef,
    ctaLabel,
    requiresDomFallback,
  };
}

export function buildConsentGateFallbackCode(ctaLabel?: string): string {
  const explicitCta = JSON.stringify(ctaLabel || '');
  return `
(async () => {
  const termsRe = /terms\\s*(and|&)\\s*conditions|agree\\s*to\\s*(the\\s*)?terms|over\\s*18|years?\\s*old/i;
  const ctaRe = /i'?m\\s*ready\\s*to\\s*play|ready\\s*to\\s*play|start|continue|proceed|enter|play/i;
  const explicitLabel = (${explicitCta} || '').toLowerCase().trim();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const isVisible = (el) => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
  };
  const isDisabled = (el) => {
    if (!el) return null;
    if (el instanceof HTMLButtonElement) {
      return !!(el.disabled || el.getAttribute('aria-disabled') === 'true' || el.hasAttribute('disabled'));
    }
    return !!(el.getAttribute && (el.getAttribute('aria-disabled') === 'true' || el.hasAttribute('disabled')));
  };

  const readLabel = (el) => (el.textContent || el.getAttribute('aria-label') || '').trim();

  const allButtons = Array.from(document.querySelectorAll('button, [role="button"]'));
  const ctaCandidates = allButtons.filter((btn) => {
    const label = readLabel(btn).toLowerCase();
    if (!label) return false;
    if (explicitLabel && label.includes(explicitLabel)) return true;
    return ctaRe.test(label);
  });
  const cta = ctaCandidates.find(isVisible) || ctaCandidates[0] || null;
  const ctaDisabledInitial = isDisabled(cta);

  const findScopeRoot = () => {
    if (!cta) return document;
    let node = cta;
    for (let depth = 0; depth < 8 && node; depth++) {
      const text = (node.textContent || '').trim();
      if (text && termsRe.test(text)) return node;
      node = node.parentElement;
    }
    return cta.closest('dialog, [role="dialog"], [class*="modal" i], section, article, div') || document;
  };
  const scopeRoot = findScopeRoot();
  const scopedQuery = (selector) => {
    if (scopeRoot && typeof scopeRoot.querySelectorAll === 'function') {
      return Array.from(scopeRoot.querySelectorAll(selector));
    }
    return Array.from(document.querySelectorAll(selector));
  };

  const checkboxSelector = [
    'input[type="checkbox"]', '[role="checkbox"]', '[role="switch"]',
    '[aria-checked]', '[class*="checkbox" i]', '[class*="checkmark" i]',
  ].join(', ');
  const checkboxCandidates = scopedQuery(checkboxSelector);
  const textAnchors = scopedQuery('label, p, div, span').filter((el) =>
    termsRe.test((el.textContent || '').trim()),
  );

  const isLikelyToggleContainer = (el) => {
    if (!el || !(el instanceof HTMLElement)) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === 'a') return false;
    const toggleSelector =
      'label, [role="checkbox"], [role="switch"], [aria-checked], ' +
      '[class*="checkbox" i], [class*="checkmark" i]';
    if (el.matches(toggleSelector)) {
      return true;
    }
    const role = (el.getAttribute('role') || '').toLowerCase();
    if (role === 'button') return true;
    if (typeof el.onclick === 'function' || el.hasAttribute('onclick')) return true;
    const cls = (el.className || '').toString().toLowerCase();
    if (cls.includes('cursor-pointer') || cls.includes('pointer')) return true;
    const style = window.getComputedStyle(el);
    if (style.cursor === 'pointer') return true;
    return false;
  };

  const fireClick = (el) => {
    if (!el || !(el instanceof HTMLElement)) return false;
    if (!isVisible(el)) return false;
    try {
      el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      el.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, cancelable: true }));
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    } catch {
      // fall through to .click()
    }
    try {
      el.click();
      return true;
    } catch {
      return false;
    }
  };

  const findTermsRowTarget = () => {
    for (const anchor of textAnchors.slice(0, 16)) {
      if (!(anchor instanceof HTMLElement)) continue;
      let node = anchor;
      for (let depth = 0; depth < 6 && node; depth++) {
        if (!node) break;
        const text = (node.textContent || '').trim();
        if (text && termsRe.test(text) && isLikelyToggleContainer(node)) {
          return node;
        }
        node = node.parentElement;
      }
    }
    return null;
  };

  const findTermsTextTarget = () => {
    for (const anchor of textAnchors.slice(0, 12)) {
      if (!(anchor instanceof HTMLElement)) continue;
      const tag = anchor.tagName.toLowerCase();
      if (tag === 'a') continue;
      const label = (anchor.textContent || '').trim();
      if (!termsRe.test(label)) continue;
      if (label.length < 20) continue;
      return anchor;
    }
    return null;
  };

  const findCustomToggleTarget = () => {
    for (const anchor of textAnchors.slice(0, 12)) {
      if (!(anchor instanceof HTMLElement)) continue;
      let node = anchor;
      for (let depth = 0; depth < 6 && node; depth++) {
        if (isLikelyToggleContainer(node)) {
          return node;
        }
        node = node.parentElement;
      }
    }
    return null;
  };

  const isChecked = (el) => {
    if (!el) return null;
    if (el instanceof HTMLInputElement && el.type === 'checkbox') return !!el.checked;
    const aria = (el.getAttribute('aria-checked') || '').toLowerCase();
    if (aria === 'true') return true;
    if (aria === 'false') return false;
    return null;
  };

  let checkbox = null;
  let semanticCheckboxFound = false;
  let customToggleUsed = false;
  let customToggleStrategy = null;
  for (const anchor of textAnchors.slice(0, 10)) {
    const container = anchor.closest('label, form, section, article, dialog, div') || anchor.parentElement;
    if (!container) continue;
    const nested = container.querySelector(checkboxSelector);
    if (nested) {
      checkbox = nested;
      break;
    }
  }
  if (!checkbox) checkbox = checkboxCandidates.find(isVisible) || checkboxCandidates[0] || null;
  semanticCheckboxFound = !!checkbox;

  if (!checkbox) {
    const termsRowTarget = findTermsRowTarget();
    if (termsRowTarget) {
      checkbox = termsRowTarget;
      customToggleUsed = true;
      customToggleStrategy = 'terms_row';
    } else {
      const termsTextTarget = findTermsTextTarget();
      if (termsTextTarget) {
        checkbox = termsTextTarget;
        customToggleUsed = true;
        customToggleStrategy = 'terms_text';
      } else {
        const customToggle = findCustomToggleTarget();
        if (customToggle) {
          checkbox = customToggle;
          customToggleUsed = true;
          customToggleStrategy = 'container';
        }
      }
    }
  }

  const before = isChecked(checkbox);
  let toggled = false;
  if (checkbox) {
    if (customToggleUsed) {
      toggled = fireClick(checkbox);
      await sleep(90);
      if (cta && isDisabled(cta) && checkbox.parentElement) {
        fireClick(checkbox.parentElement);
        await sleep(90);
      }
    } else if (before !== true) {
      // React controlled checkbox workaround: React overrides the checked property
      // setter, so standard click() toggles the native checked value but React resets
      // it on the next microtask. To bypass this, write through the native prototype
      // setter (which React can't intercept), then dispatch input + change events that
      // React's synthetic event system picks up and processes as a real user action.
      if (checkbox instanceof HTMLInputElement && checkbox.type === 'checkbox') {
        const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'checked');
        if (proto && proto.set) {
          proto.set.call(checkbox, true);
          checkbox.dispatchEvent(new Event('input', { bubbles: true }));
          checkbox.dispatchEvent(new Event('change', { bubbles: true }));
          toggled = true;
        } else {
          toggled = fireClick(checkbox);
        }
      } else {
        toggled = fireClick(checkbox);
      }
      await sleep(90);
    } else {
      toggled = true;
    }
  }
  const after = isChecked(checkbox);

  const ctaDisabledAfterToggle = isDisabled(cta);
  let clickedCta = false;
  if (cta && ctaDisabledAfterToggle === false) {
    clickedCta = fireClick(cta);
    await sleep(90);
  }

  // If toggle didn't enable the CTA (e.g. React controlled checkbox where JS events
  // don't trigger React state updates), tag the checkbox with a data attribute so
  // Playwright can click it from Node.js with a trusted browser event. Playwright's
  // native click generates trusted pointer events that React's event delegation captures.
  let needsPlaywrightClick = false;
  if (checkbox && semanticCheckboxFound && ctaDisabledAfterToggle === true && !customToggleUsed) {
    checkbox.setAttribute('data-consent-gate-checkbox', '1');
    needsPlaywrightClick = true;
  }

  return {
    foundTermsText: textAnchors.length > 0,
    foundCheckbox: !!checkbox,
    semanticCheckboxFound,
    checkboxStateBefore: before,
    checkboxStateAfter: after,
    toggled,
    foundCta: !!cta,
    ctaLabel: cta ? readLabel(cta) : null,
    ctaDisabledInitial,
    ctaDisabledAfterToggle,
    clickedCta,
    customToggleUsed,
    customToggleStrategy,
    needsPlaywrightClick,
    scopeTag: scopeRoot && scopeRoot.tagName ? scopeRoot.tagName.toLowerCase() : 'document',
  };
})()
  `.trim();
}

interface ConsentUnlockProbe {
  ctaFound: boolean;
  ctaDisabled: boolean | null;
  termsVisible: boolean;
}

// ============================================
// resolveConsentGatePreflight() — Resolve a consent gate before the Investigator starts
// ============================================
// Called from the orchestrator after the initial snapshot, BEFORE the investigator loop.
// Uses Playwright directly (not executeTool) — lightweight, no drain detection needed
// because the wallet isn't connected yet during preflight.
//
// Resolution strategy (mirrors the in-loop logic but simplified):
// 1. Click checkbox via aria ref → getByRole (fast, reliable)
// 2. If no ref or click failed → DOM fallback (comprehensive JS eval)
// 3. Click CTA via ref or text match (if DOM fallback didn't already)
// 4. Verify unlock via verifyConsentGateUnlock()
//
// Returns true if the consent gate was successfully resolved.
export async function resolveConsentGatePreflight(
  page: Page,
  gate: ConsentGateDetection,
  snapshot: SnapshotResult,
  vlog: VLog,
): Promise<boolean> {
  const preUrl = page.url();

  // Track whether we need to fall back to the comprehensive DOM approach.
  // Starts true if detection already flagged no aria checkbox ref.
  let usedDomFallback = gate.requiresDomFallback;

  // Track whether the DOM fallback already clicked the CTA for us
  // (the fallback JS handles toggle + CTA click in one shot).
  let domFallbackClickedCta = false;

  // ---- Step 1: Click the consent checkbox ----
  // Try ref-based click first (uses the same resolution as click.ts:79):
  // snapshot.refs maps "@eN" → { role, name, nth }, then getByRole().nth() locates it.
  if (gate.checkboxRef && !usedDomFallback) {
    const entry = snapshot.refs.get(gate.checkboxRef);
    if (entry) {
      try {
        const locator = page.getByRole(entry.role as any, { name: entry.name, exact: false }).nth(entry.nth);
        await locator.click({ timeout: 3000 });
        // Wait for page to settle (checkbox toggle may trigger JS state updates)
        await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(300);
        vlog.log(`[CONSENT_PREFLIGHT] Clicked checkbox ${gate.checkboxRef} ("${gate.checkboxLabel}")`);
      } catch {
        // Ref-based click failed — element may have changed or be unclickable.
        // Switch to DOM fallback which handles edge cases (custom toggles, etc.)
        vlog.log('[CONSENT_PREFLIGHT] Checkbox ref click failed — switching to DOM fallback');
        usedDomFallback = true;
      }
    } else {
      // Ref not found in snapshot — shouldn't happen but handle gracefully
      usedDomFallback = true;
    }
  }

  // ---- Step 2: DOM fallback (if ref-based click unavailable or failed) ----
  // The buildConsentGateFallbackCode() generates a comprehensive JS eval that:
  // - Finds the checkbox/toggle near terms text
  // - Toggles it (handles custom toggles, aria-checked, etc.)
  // - Clicks the CTA if it becomes enabled
  // All in one shot — no separate steps needed.
  if (usedDomFallback) {
    const code = buildConsentGateFallbackCode(gate.ctaLabel);
    let needsPlaywrightClick = false;
    try {
      const result = (await page.evaluate(code)) as {
        clickedCta?: boolean;
        needsPlaywrightClick?: boolean;
      } | null;
      domFallbackClickedCta = !!result?.clickedCta;
      needsPlaywrightClick = !!result?.needsPlaywrightClick;
      vlog.log(`[CONSENT_PREFLIGHT] DOM fallback executed, clickedCta=${domFallbackClickedCta}`);
    } catch (err: any) {
      vlog.log(`[CONSENT_PREFLIGHT] DOM fallback failed: ${err.message}`);
    }
    await page.waitForTimeout(300);

    // ---- Step 2b: Playwright click fallback for React controlled checkboxes ----
    // When the JS eval finds a checkbox but the CTA stays disabled (React ignores
    // untrusted JS events), the checkbox was tagged with a data attribute. Playwright's
    // native .click() generates trusted pointer events that React's event delegation
    // captures — this works universally across React, Vue, Svelte, Angular, etc.
    if (needsPlaywrightClick && !domFallbackClickedCta) {
      try {
        const checkboxLocator = page.locator('[data-consent-gate-checkbox="1"]');
        // Uncheck first if the prototype setter already set checked=true — React's
        // state still holds false, so click from checked→unchecked then unchecked→checked
        // gives React a clean toggle cycle.
        const isAlreadyChecked = await checkboxLocator.isChecked({ timeout: 2000 }).catch(() => false);
        if (isAlreadyChecked) {
          await checkboxLocator.click({ timeout: 2000 });
          await page.waitForTimeout(200);
        }
        await checkboxLocator.click({ timeout: 2000 });

        // Wait for React to re-render and enable the CTA. Without this, the CTA click
        // in Step 3 races React's state update and lands on a still-disabled button.
        // Poll for up to 1.5s — React re-renders are typically <100ms but we allow slack.
        // Uses a string expression because this runs in the browser context, and the
        // backend tsconfig doesn't include DOM types.
        if (gate.ctaLabel) {
          const escapedLabel = gate.ctaLabel.replace(/'/g, "\\'");
          await page
            .waitForFunction(
              `(() => {
                const label = '${escapedLabel}'.toLowerCase();
                const buttons = Array.from(document.querySelectorAll('button'));
                const cta = buttons.find(b => (b.textContent || '').toLowerCase().includes(label));
                return cta && !cta.disabled;
              })()`,
              { timeout: 1500 },
            )
            .catch(() => {});
        } else {
          await page.waitForTimeout(500);
        }

        vlog.log('[CONSENT_PREFLIGHT] Playwright checkbox click succeeded');

        // Clean up the data attribute marker
        await page.evaluate(
          `document.querySelector('[data-consent-gate-checkbox]')?.removeAttribute('data-consent-gate-checkbox')`,
        );
      } catch {
        vlog.log('[CONSENT_PREFLIGHT] Playwright checkbox click failed');
        // Clean up even on failure
        await page
          .evaluate(
            `document.querySelector('[data-consent-gate-checkbox]')?.removeAttribute('data-consent-gate-checkbox')`,
          )
          .catch(() => {});
      }
    }
  }

  // ---- Step 3: Click CTA (if DOM fallback didn't already click it) ----
  // The CTA (e.g. "I'm ready to play") should now be enabled after the checkbox toggle.
  if (!domFallbackClickedCta) {
    if (gate.ctaRef) {
      // Try ref-based CTA click
      const entry = snapshot.refs.get(gate.ctaRef);
      if (entry) {
        try {
          const locator = page.getByRole(entry.role as any, { name: entry.name, exact: false }).nth(entry.nth);
          await locator.click({ timeout: 3000 });
          await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
          await page.waitForTimeout(300);
          vlog.log(`[CONSENT_PREFLIGHT] Clicked CTA ${gate.ctaRef} ("${gate.ctaLabel}")`);
        } catch {
          vlog.log(`[CONSENT_PREFLIGHT] CTA ref click failed`);
        }
      }
    } else if (gate.ctaLabel) {
      // Text-based CTA click — last resort, broadest matching
      try {
        const locator = page.getByText(gate.ctaLabel, { exact: false }).first();
        await locator.click({ timeout: 3000 });
        await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(300);
        vlog.log(`[CONSENT_PREFLIGHT] Clicked CTA by text ("${gate.ctaLabel}")`);
      } catch {
        vlog.log(`[CONSENT_PREFLIGHT] CTA text click failed`);
      }
    }
  }

  // ---- Step 4: Verify that the consent gate was actually unlocked ----
  // Uses the existing verifyConsentGateUnlock() which checks:
  // URL changed, CTA became enabled, or consent modal disappeared.
  return verifyConsentGateUnlock(page, gate.ctaLabel, preUrl, vlog);
}

export async function verifyConsentGateUnlock(
  page: Page,
  ctaLabel: string,
  preUrl: string,
  vlog: VLog,
): Promise<boolean> {
  await page.waitForTimeout(500);

  const explicitCta = JSON.stringify(ctaLabel || '');
  const probeJs = `
(() => {
  const termsRe = /terms\\s*(and|&)\\s*conditions|agree\\s*to\\s*(the\\s*)?terms|over\\s*18|years?\\s*old/i;
  const ctaRe = /i'?m\\s*ready\\s*to\\s*play|ready\\s*to\\s*play|start|continue|proceed|enter|play/i;
  const explicitLabel = (${explicitCta} || '').toLowerCase().trim();
  const isVisible = (el) => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
  };
  const readLabel = (el) => (el.textContent || el.getAttribute('aria-label') || '').trim().toLowerCase();
  const allButtons = Array.from(document.querySelectorAll('button, [role="button"]'));
  const ctaCandidates = allButtons.filter((btn) => {
    const label = readLabel(btn);
    if (!label) return false;
    if (explicitLabel && label.includes(explicitLabel)) return true;
    return ctaRe.test(label);
  });
  const cta = ctaCandidates.find(isVisible) || null;
  const ctaDisabled = cta
    ? !!((cta instanceof HTMLButtonElement && cta.disabled) ||
        cta.getAttribute('aria-disabled') === 'true' ||
        cta.hasAttribute('disabled'))
    : null;

  const termsVisible = Array.from(document.querySelectorAll('label, p, div, span')).some((el) => {
    if (!isVisible(el)) return false;
    return termsRe.test((el.textContent || '').trim());
  });

  return { ctaFound: !!cta, ctaDisabled, termsVisible };
})()
  `;

  try {
    const probe = (await page.evaluate(probeJs)) as ConsentUnlockProbe;
    const urlChanged = page.url() !== preUrl;
    if (urlChanged) {
      vlog.log(`[CONSENT_GATE] unlock success: URL changed ${preUrl} -> ${page.url()}`);
      return true;
    }
    if (probe.ctaFound && probe.ctaDisabled === false) {
      vlog.log('[CONSENT_GATE] unlock success: CTA became enabled');
      return true;
    }
    if (!probe.ctaFound && !probe.termsVisible) {
      vlog.log('[CONSENT_GATE] unlock success: consent modal no longer visible');
      return true;
    }
    vlog.log(
      `[CONSENT_GATE] unlock probe: ctaFound=${probe.ctaFound} ` +
        `ctaDisabled=${probe.ctaDisabled} termsVisible=${probe.termsVisible}`,
    );
    return false;
  } catch (err: any) {
    vlog.log(`[CONSENT_GATE] unlock probe failed: ${err.message}`);
    return false;
  }
}
