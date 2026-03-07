// ============================================
// utils/authGate.ts — Auth Gate Detection + Classification
// ============================================
// Detects when the Investigator hits an authentication wall (login, wallet
// connect, paywall) that prevents further investigation. Classifies the
// auth type so the Judge can render an appropriate verdict.
//
// Detection runs after each Investigator step, checking:
// 1. DOM text for auth-related strings ("please sign in", "connect wallet", etc.)
// 2. Evidence payloads for auth-related strings (from report_evidence calls)
//
// When an auth gate is detected, the Investigator stops wasting steps trying
// to proceed (it can't log in), auto-emits evidence, and the Judge uses the
// auth gate info to render a clean "auth-gated" verdict.
//
// The AUTH_ENABLED / AUTH_TYPES_ALLOWED config flags provide a clean extension
// point for future wallet-connect or login automation.

import { Page } from 'playwright';

import { VLog } from '../logger';
import { EvidenceArtifact } from '../types';

// ============================================
// Types
// ============================================

// What kind of auth wall was detected.
export type AuthType = 'wallet-connect' | 'email-oauth' | 'paywall' | 'unknown';

// Result from the auth gate detection check.
export interface AuthGateDetection {
  detected: boolean; // Whether an auth wall was found
  authType: AuthType; // Classification of the auth wall
  trigger: string; // The text/element that triggered detection
  blockingRef: string | null; // Ref of the auth button if found in snapshot
}

// ============================================
// Auth gate detection patterns
// ============================================

// Visible text patterns that indicate an auth wall.
// These are the strings we look for in the page DOM text.
const AUTH_TEXT_PATTERNS = [
  /please sign in/i,
  /sign in to/i,
  /log in to/i,
  /connect wallet/i,
  /connect your wallet/i,
  /please connect/i,
  /sign up to/i,
  /subscribe to (access|use|unlock)/i,
  /upgrade to (access|use|unlock)/i,
  /buy credits/i,
  /purchase credits/i,
  /unlock with/i,
  /premium only/i,
  /members only/i,
  /login required/i,
  /authentication required/i,
  /you must be logged in/i,
  /create an account/i,
];

// ============================================
// Auth type classification patterns
// ============================================

// Map detected text to auth type. First match wins.
const AUTH_TYPE_RULES: [RegExp, AuthType][] = [
  [/(wallet|connect wallet|web3|metamask|phantom|solflare)/i, 'wallet-connect'],
  [/(sign in|log in|sign up|oauth|google|github|discord|login|create an account)/i, 'email-oauth'],
  [/(credits|subscribe|upgrade|premium|pay|purchase|unlock with|members only)/i, 'paywall'],
];

// Classify the auth type from the trigger text.
// Returns "unknown" if no specific pattern matches.
function classifyAuthType(triggerText: string): AuthType {
  for (const [pattern, type] of AUTH_TYPE_RULES) {
    if (pattern.test(triggerText)) return type;
  }
  return 'unknown';
}

// ============================================
// detectAuthGate — check if the current page has an auth wall
// ============================================
// Runs two checks:
// 1. DOM text scan — JS probe for visible text matching auth patterns
// 2. Evidence scan — check if any evidence payload contains auth strings
//
// Returns a detection result with the auth type and trigger text.
// No LLM calls — fully deterministic.
export async function detectAuthGate(page: Page, evidence: EvidenceArtifact[], vlog: VLog): Promise<AuthGateDetection> {
  // Default: no auth gate detected
  const noGate: AuthGateDetection = {
    detected: false,
    authType: 'unknown',
    trigger: '',
    blockingRef: null,
  };

  // --- Check 1: DOM text scan ---
  // Run a JS probe that checks visible text for auth patterns.
  // We limit to first 5000 chars of body text to avoid performance issues.
  const AUTH_PROBE_JS = `
(() => {
  const text = document.body.innerText.slice(0, 5000).toLowerCase();
  const patterns = ${JSON.stringify(AUTH_TEXT_PATTERNS.map((p) => p.source))};
  for (const p of patterns) {
    const regex = new RegExp(p, "i");
    const match = text.match(regex);
    if (match) return { found: true, trigger: match[0], source: "dom" };
  }
  return { found: false, trigger: "", source: "" };
})()`;

  try {
    const probeResult = (await page.evaluate(AUTH_PROBE_JS)) as {
      found: boolean;
      trigger: string;
      source: string;
    };

    if (probeResult.found) {
      const authType = classifyAuthType(probeResult.trigger);
      vlog.log(`[AUTH_GATE] detected type=${authType} trigger="${probeResult.trigger}" source=dom`);
      return {
        detected: true,
        authType,
        trigger: probeResult.trigger,
        blockingRef: null,
      };
    }
  } catch {
    // JS probe failed — continue to evidence scan
  }

  // --- Check 2: Evidence scan ---
  // Check recent evidence payloads for auth-related strings.
  // Only check the last 5 evidence items to avoid false positives from
  // old evidence gathered earlier on a different page.
  // Skip artifacts auto-emitted by the auth gate itself — their payloads
  // contain the trigger text ("sign in to") which would cause the gate to
  // re-detect itself on every subsequent check, even after the auth wall
  // has been bypassed (e.g. via wallet connect).
  const recentEvidence = evidence.slice(-5);
  for (const e of recentEvidence) {
    if (e.payload.startsWith('Auth gate detected:')) continue;
    const payload = e.payload.toLowerCase();
    for (const pattern of AUTH_TEXT_PATTERNS) {
      const match = payload.match(pattern);
      if (match) {
        const authType = classifyAuthType(match[0]);
        vlog.log(`[AUTH_GATE] detected type=${authType} trigger="${match[0]}" source=evidence`);
        return {
          detected: true,
          authType,
          trigger: match[0],
          blockingRef: null,
        };
      }
    }
  }

  return noGate;
}
