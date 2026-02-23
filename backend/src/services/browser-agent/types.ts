// ============================================
// types.ts — v3 internal type definitions
// ============================================
// All interfaces used by the v3 multi-agent verification system.
// These are internal to browserAgent3/ — shared types like ClaimVerdict
// are imported from the top-level types.

// Types shared across the verification system
import { ExtractedClaim } from '../../types/claim';
import { ClaimReasonCode, ClaimStatus, ClaimVerdict, VerificationResult } from '../../types/verification';
// DrainReport from the wallet module — attached to per-claim results when drain is detected.
import type { DrainReport } from './wallet';

// Re-export shared types so other v3 modules can import from one place
export type { ClaimReasonCode, ClaimStatus, ClaimVerdict, DrainReport, ExtractedClaim, VerificationResult };

// Claim lanes used by the classifier and evidence gate.
// - api: claim involves HTTP endpoints, APIs, tokens, headers
// - ui: claim involves interactive UI workflows (forms, buttons, pages)
// - realtime: claim involves live/streaming data (WebSocket, SSE, feeds)
// - wallet-connect: wallet connection, message signing, portfolio views, token balance checks
//   (read-only wallet interaction — no on-chain writes, no funding needed)
// - wallet-transact: swaps, buy/sell, SOL transfers, staking, holder-gated content
//   (on-chain writes that require a funded wallet — triggers wallet funding)
//   wallet-transact implies wallet-connect (you need a connected wallet to transact).
//
// Both wallet sub-lanes are additive — a claim can have ['wallet-connect', 'ui'] etc.
// Used by degraded mode to skip wallet-dependent claims when funding fails.
export type ClaimType = 'api' | 'ui' | 'realtime' | 'wallet-connect' | 'wallet-transact';

// Minimal deterministic attempt counters used by the evidence gate.
export interface InvestigationStats {
  httpRequestAttempts: number;
  uiExecutionAttempts: number;
  realtimeObservationMs: number;
  realtimeConnectionProbes: number;
}

export const EMPTY_INVESTIGATION_STATS: InvestigationStats = {
  httpRequestAttempts: 0,
  uiExecutionAttempts: 0,
  realtimeObservationMs: 0,
  realtimeConnectionProbes: 0,
};

// ============================================
// Ref-based element targeting types
// ============================================
// Used by the snapshot system to assign stable refs (e.g., "@e3") to
// interactive elements. The Investigator can then click/type using
// just the ref instead of spelling out role + name every time.

// Maps a ref like "@e3" to its Playwright locator info.
// nth handles duplicate role+name combos (e.g., 14 "Copy URL" buttons).
// To resolve: page.getByRole(role, { name, exact: false }).nth(nth)
export interface RefEntry {
  role: string; // ARIA role: "button", "link", "textbox", etc.
  name: string; // Accessible name: "Connect Wallet", "Docs", etc.
  nth: number; // 0-indexed position among same role+name matches
}

// Return type from extractDOM — full snapshot + interactive-only + compact ref JSON + map.
// The full snapshot is sent on first visit to a URL.
// The interactive-only snapshot is sent on revisited URLs with content changes (saves ~60-70% tokens).
// The compact JSON is sent on repeat visits when content is unchanged.
// The refs map is used internally to resolve @eN refs in tool calls.
export interface SnapshotResult {
  full: string; // Annotated YAML with [ref=@e1] markers (for first visit)
  interactiveOnly: string; // Filtered YAML: only interactive + status + structural parent roles (for revisited URLs)
  compactJSON: { ref: string; role: string; name: string }[]; // JSON array for LLM context (cheapest)
  refs: Map<string, RefEntry>; // Lookup map for resolving refs in click/typeText tool calls
  hash: string; // Quick hash of interactive elements for SPA change detection
}

// ============================================
// Evidence stage — tracks how far we got in activating a feature
// ============================================
// The verification model requires progressing through stages:
//   capability_detected → interaction_possible → execution_attempted
//   → execution_succeeded / real_output_observed
// A claim is only VERIFIED if we reach execution_succeeded or real_output_observed.
// "negative" is a special stage for counter-evidence (feature missing/broken).
export type EvidenceStage =
  | 'capability_detected' // Feature page/UI/endpoint found
  | 'interaction_possible' // Can interact (inputs visible, API accepts requests) but haven't yet
  | 'execution_attempted' // Tried to activate (submitted form, called API, typed input)
  | 'execution_succeeded' // Activation worked — got expected output/response
  | 'real_output_observed' // Observed real system output (data rendered, file generated, state changed)
  | 'negative'; // Counter-evidence: feature missing, broken, placeholder

// A single piece of structured evidence gathered by the Investigator.
// Every report_evidence call produces one of these.
export interface EvidenceArtifact {
  type: 'ui' | 'api' | 'doc' | 'code' | 'negative'; // What kind of evidence
  claim_fragment: string; // Which part of the claim this addresses
  location: string; // URL + how to reproduce (click path or CSS selector)
  payload: string; // Exact data: status codes, text snippets, API responses
  strength: 'strong' | 'medium' | 'weak'; // How convincing this evidence is
  stage: EvidenceStage; // How far along the activation pipeline this evidence is
}

// ============================================
// Activation state — computed from evidence to track verification progress
// ============================================
// These three booleans summarize how far the Investigator has progressed
// toward functionally proving a claim. The Judge requires all three for VERIFIED.
export interface ActivationState {
  hasCapability: boolean; // At least one evidence with stage capability_detected or deeper
  hasAttempt: boolean; // At least one evidence with stage execution_attempted or deeper
  hasSuccessOrRealOutput: boolean; // At least one evidence with stage execution_succeeded or real_output_observed
}

// ============================================
// Activation helper functions
// ============================================

// Infer the evidence stage from type and strength when stage is not explicitly provided.
// Used for backward compatibility — old evidence without a stage field gets one inferred.
// Mapping: strong → execution_succeeded, medium → interaction_possible, weak → capability_detected.
// Negative type always maps to "negative" stage regardless of strength.
export function inferStage(type: EvidenceArtifact['type'], strength: EvidenceArtifact['strength']): EvidenceStage {
  // Counter-evidence is always "negative" stage
  if (type === 'negative') return 'negative';

  // Map strength to the most likely stage
  switch (strength) {
    case 'strong':
      return 'execution_succeeded';
    case 'medium':
      return 'interaction_possible';
    case 'weak':
      return 'capability_detected';
  }
}

// Compute the overall activation state from all gathered evidence.
// Returns three booleans: hasCapability, hasAttempt, hasSuccessOrRealOutput.
// The Judge uses these to decide whether the claim has been functionally proven.
export function computeActivationState(evidence: EvidenceArtifact[]): ActivationState {
  let hasCapability = false;
  let hasAttempt = false;
  let hasSuccessOrRealOutput = false;

  for (const e of evidence) {
    // Skip negative/counter-evidence — it doesn't contribute to activation progress
    if (e.stage === 'negative') continue;

    // Any non-negative evidence means we at least detected the capability
    hasCapability = true;

    // execution_attempted and deeper stages count as an attempt
    if (e.stage === 'execution_attempted' || e.stage === 'execution_succeeded' || e.stage === 'real_output_observed') {
      hasAttempt = true;
    }

    // Only the final stages count as success
    if (e.stage === 'execution_succeeded' || e.stage === 'real_output_observed') {
      hasSuccessOrRealOutput = true;
    }
  }

  return { hasCapability, hasAttempt, hasSuccessOrRealOutput };
}

// Check if a single evidence artifact represents strong execution proof.
// Used by the learning save gate — only save learnings when we have
// concrete execution evidence, not just UI presence.
export function isStrongExecution(e: EvidenceArtifact): boolean {
  return e.strength === 'strong' && (e.stage === 'execution_succeeded' || e.stage === 'real_output_observed');
}

// ============================================
// Interactivity analysis — classifies page interactive elements
// ============================================
// Used by the Judge to detect "stale UI" pages that show hardcoded content
// with no way to fill inputs, DO actions, or connect wallets.
// The refs Map from extractDOM() already has every interactive element's role.
// We classify each into three buckets:
//   - INPUT: things you can FILL (textbox, searchbox, combobox, slider, spinbutton)
//   - ACTION: things you can DO (buttons, checkboxes, radios, switches)
//   - NAVIGATION: things that just move between pages (link, tab, menuitem, option)
//
// Stale UI detection is conservative and should only trigger on truly barren pages.
// "No inputs" alone is not enough: action/navigation density and network activity
// are considered by the orchestrator before applying a stale short-circuit.

// The result of analyzing a page's interactive elements.
// Computed from the SnapshotResult.refs Map — no LLM calls, pure classification.
export interface InteractivityAnalysis {
  inputCount: number; // textbox, searchbox, combobox, slider, spinbutton
  actionCount: number; // button, checkbox, radio, switch
  navigationCount: number; // link, tab, menuitem, option
  totalInteractive: number; // sum of all three
}

// ARIA roles that represent INPUT elements — things users FILL with data.
// A page with zero inputs has nothing to "fill" — strongest signal of static site.
const INPUT_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'slider', 'spinbutton']);

// ARIA roles that represent ACTION elements — things users DO (not navigate).
// Counted for context, but the stale UI rule only checks inputs + API calls.
// A "Mute Music" button is an action, but it doesn't prove backend functionality.
const ACTION_ROLES = new Set(['button', 'checkbox', 'radio', 'switch']);

// ARIA roles that represent NAVIGATION — just moving between pages/tabs.
// Not evidence of functionality. A site with only nav links is static display.
const NAVIGATION_ROLES = new Set(['link', 'tab', 'menuitem', 'option']);

// Compute the interactivity analysis from a refs Map (from SnapshotResult.refs).
// No LLM calls — pure classification of the existing snapshot data.
// Called by the orchestrator before passing evidence to the Judge.
export function analyzeInteractivity(refs: Map<string, RefEntry>): InteractivityAnalysis {
  let inputCount = 0;
  let actionCount = 0;
  let navigationCount = 0;

  // Iterate every interactive element on the page and classify by role
  for (const [, entry] of refs) {
    if (INPUT_ROLES.has(entry.role)) {
      inputCount++;
    } else if (ACTION_ROLES.has(entry.role)) {
      actionCount++;
    } else if (NAVIGATION_ROLES.has(entry.role)) {
      navigationCount++;
    }
  }

  return {
    inputCount,
    actionCount,
    navigationCount,
    totalInteractive: inputCount + actionCount + navigationCount,
  };
}

// Deterministic analysis of the website before any LLM calls.
// Extracted by runPreflight() to give the Strategist useful context.
export interface PreflightReport {
  techSignals: string[]; // Framework hints: "Next.js", "React", "Vue", etc.
  navLinks: string[]; // All <a> hrefs from <nav> elements
  footerLinks: string[]; // All <a> hrefs from <footer> elements
  knownEndpoints: { url: string; status: number }[]; // HEAD request results for common API paths
  authHints: string[]; // "cloudflare", "wallet-connect", "login-form", etc.
  cloudflare: boolean; // Whether the site is behind Cloudflare challenge
}

// A persisted learning from a past investigation.
// Loaded by the Strategist to inform future strategies.
export interface Learning {
  id: string; // Unique ID (random hex)
  created: string; // ISO timestamp
  score: number; // Quality score — starts at 1.0, decays on failure
  site_pattern: string; // Generic pattern description (not site-specific)
  obstacle: string; // What problem was encountered
  solution: string; // How it was solved
  proof_sketch: string; // Concrete proof that the solution worked
  claim_keywords: string[]; // Keywords for matching against future claims
  times_used: number; // How many times this learning was retrieved
  times_succeeded: number; // How many times it led to a successful verdict
}

// Response from the Opus Advisor when the Investigator is stuck.
export interface OpusResponse {
  strategy: string; // What to try next
  steps: string[]; // Specific actions to take
  verdict_recommendation: ClaimStatus | null; // Advisory — Judge decides
  reasoning: string; // Why this approach should work
  learnable: boolean; // Whether this strategy is worth saving
  learning_summary: string; // Generic pattern description for the learning
}

// Output from the Judge agent.
export interface JudgeVerdict {
  status: 'verified' | 'larp' | 'retry'; // The verdict
  evidence: string; // Concise summary (under 150 chars)
  detail: string; // Nuance: "fully functional", "exists but broken", etc.
  feedback?: string; // If retry: specific instructions for the Investigator
}

// Result of verifying a single claim (internal — includes learning metadata).
export interface SingleClaimResult {
  result: ClaimVerdict; // The final verdict for this claim
  claimTypes: ClaimType[]; // Lanes assigned by claim classifier
  reasonCode: ClaimReasonCode; // Terminal reason code used for metrics/analysis
  confidence: number; // 0..1 confidence attached to terminal verdict
  preconditionsMissing: string[]; // Explicit unmet prerequisites (if any)
  opusUsed: boolean; // Whether Opus was consulted
  opusResponse?: OpusResponse; // Opus's response (if used)
  evidence: EvidenceArtifact[]; // All evidence gathered
  stats: InvestigationStats; // Deterministic attempt counters
  durationMs: number; // End-to-end claim latency
  sonnetInputTokens: number; // Sonnet token usage (investigator steps + strategist + judge)
  sonnetOutputTokens: number;
  opusUnlockInputTokens: number; // Opus Input Unlock: callOpusInputUnlock mini-loop
  opusUnlockOutputTokens: number;
  opusUnlockCalls: number;
  opusFallbackInputTokens: number; // Opus Fallback: Sonnet timeout → Opus retry
  opusFallbackOutputTokens: number;
  opusFallbackCalls: number;
  opusAdvisorInputTokens: number; // Opus Advisor: callOpusAdvisor escalation
  opusAdvisorOutputTokens: number;
  opusAdvisorCalls: number;
  sonnetCalls: number; // Number of Sonnet API calls
  usedLearningIds: string[]; // Which learnings were used
  authBlocked?: boolean; // Whether the feature was behind an auth wall
  authType?: string; // Type of auth wall: "wallet-connect", "email-oauth", "paywall", "unknown"
  drainReport?: DrainReport; // Set when the investigation wallet was drained during this claim
}
