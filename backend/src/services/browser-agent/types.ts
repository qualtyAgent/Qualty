import { ExtractedClaim } from '../../types/claim';
import { ClaimReasonCode, ClaimStatus, ClaimVerdict, VerificationResult } from '../../types/verification';
import type { DrainReport } from './wallet';

export type { ClaimReasonCode, ClaimStatus, ClaimVerdict, DrainReport, ExtractedClaim, VerificationResult };

/**
 * Claim lanes used by the classifier and evidence gate.
 * Both wallet sub-lanes are additive — a claim can have `['wallet-connect', 'ui']` etc.
 * Used by degraded mode to skip wallet-dependent claims when funding fails.
 *
 * - `api` — HTTP endpoints, APIs, tokens, headers
 * - `ui` — interactive UI workflows (forms, buttons, pages)
 * - `realtime` — live/streaming data (WebSocket, SSE, feeds)
 * - `wallet-connect` — read-only wallet interaction (no on-chain writes, no funding needed)
 * - `wallet-transact` — on-chain writes requiring a funded wallet (implies `wallet-connect`)
 * - `external-platform` — feature lives on a non-web platform (game server, Discord bot, mobile app)
 */
export type ClaimType = 'api' | 'ui' | 'realtime' | 'wallet-connect' | 'wallet-transact' | 'external-platform';

/** Minimal deterministic attempt counters used by the evidence gate. */
export interface InvestigationStats {
  httpRequestAttempts: number;
  uiExecutionAttempts: number;
  realtimeObservationMs: number;
  realtimeConnectionProbes: number;
}

/** Zero-value starting point for investigation stats. */
export const EMPTY_INVESTIGATION_STATS: InvestigationStats = {
  httpRequestAttempts: 0,
  uiExecutionAttempts: 0,
  realtimeObservationMs: 0,
  realtimeConnectionProbes: 0,
};

/**
 * Maps a ref like `@e3` to its Playwright locator info.
 * Used by the snapshot system to assign stable refs to interactive elements,
 * so the Investigator can click/type using just the ref.
 * Resolve with: `page.getByRole(role, { name, exact: false }).nth(nth)`
 */
export interface RefEntry {
  /** ARIA role: "button", "link", "textbox", etc. */
  role: string;
  /** Accessible name: "Connect Wallet", "Docs", etc. */
  name: string;
  /** 0-indexed position among same role+name matches (handles duplicates). */
  nth: number;
}

/**
 * Return type from `extractDOM` — full snapshot + interactive-only + compact ref JSON + map.
 * The full snapshot is sent on first visit. The interactive-only snapshot is sent on revisited
 * URLs with content changes (saves ~60-70% tokens). The compact JSON is the cheapest option
 * for repeat visits when content is unchanged.
 */
export interface SnapshotResult {
  /** Annotated YAML with `[ref=@e1]` markers (first visit). */
  full: string;
  /** Filtered YAML: only interactive + status + structural parent roles (revisited URLs). */
  interactiveOnly: string;
  /** JSON array for LLM context (cheapest representation). */
  compactJSON: { ref: string; role: string; name: string }[];
  /** Lookup map for resolving `@eN` refs in click/typeText tool calls. */
  refs: Map<string, RefEntry>;
  /** Quick hash of interactive elements for SPA change detection. */
  hash: string;
}

/**
 * How far we got in activating a feature. The verification model requires progressing through:
 * `capability_detected` → `interaction_possible` → `execution_attempted`
 * → `execution_succeeded` / `real_output_observed`.
 * A claim is only VERIFIED at `execution_succeeded` or `real_output_observed`.
 * `negative` is a special stage for counter-evidence (feature missing/broken).
 */
export type EvidenceStage =
  | 'capability_detected' // Feature page/UI/endpoint found
  | 'interaction_possible' // Can interact (inputs visible, API accepts requests) but haven't yet
  | 'execution_attempted' // Tried to activate (submitted form, called API, typed input)
  | 'execution_succeeded' // Activation worked — got expected output/response
  | 'real_output_observed' // Observed real system output (data rendered, file generated, state changed)
  | 'negative'; // Counter-evidence: feature missing, broken, placeholder

/** A single piece of structured evidence gathered by the Investigator. */
export interface EvidenceArtifact {
  /** What kind of evidence: ui, api, doc, code, or negative (counter-evidence). */
  type: 'ui' | 'api' | 'doc' | 'code' | 'negative';
  /** Which part of the claim this addresses. */
  claim_fragment: string;
  /** URL + how to reproduce (click path or CSS selector). */
  location: string;
  /** Exact data: status codes, text snippets, API responses. */
  payload: string;
  /** How convincing this evidence is. */
  strength: 'strong' | 'medium' | 'weak';
  /** How far along the activation pipeline this evidence is. */
  stage: EvidenceStage;
}

/**
 * Summarizes how far the Investigator has progressed toward functionally proving a claim.
 * Computed from evidence artifacts. The Judge requires all three for VERIFIED.
 */
export interface ActivationState {
  /** At least one evidence with stage `capability_detected` or deeper. */
  hasCapability: boolean;
  /** At least one evidence with stage `execution_attempted` or deeper. */
  hasAttempt: boolean;
  /** At least one evidence with stage `execution_succeeded` or `real_output_observed`. */
  hasSuccessOrRealOutput: boolean;
}

/**
 * Infer the evidence stage from type and strength when stage is not explicitly provided.
 * Used for backward compatibility — old evidence without a stage field gets one inferred.
 *
 * Mapping: strong → `execution_succeeded`, medium → `interaction_possible`,
 * weak → `capability_detected`. Negative type always maps to `negative`.
 */
export const inferStage = (type: EvidenceArtifact['type'], strength: EvidenceArtifact['strength']): EvidenceStage => {
  if (type === 'negative') return 'negative';

  switch (strength) {
    case 'strong':
      return 'execution_succeeded';
    case 'medium':
      return 'interaction_possible';
    case 'weak':
      return 'capability_detected';
  }
};

/**
 * Compute the overall activation state from all gathered evidence.
 * The Judge uses these three booleans to decide whether the claim has been functionally proven.
 */
export const computeActivationState = (evidence: EvidenceArtifact[]): ActivationState => {
  let hasCapability = false;
  let hasAttempt = false;
  let hasSuccessOrRealOutput = false;

  for (const e of evidence) {
    if (e.stage === 'negative') continue;

    hasCapability = true;

    if (e.stage === 'execution_attempted' || e.stage === 'execution_succeeded' || e.stage === 'real_output_observed') {
      hasAttempt = true;
    }

    if (e.stage === 'execution_succeeded' || e.stage === 'real_output_observed') {
      hasSuccessOrRealOutput = true;
    }
  }

  return { hasCapability, hasAttempt, hasSuccessOrRealOutput };
};

/**
 * Check if a single evidence artifact represents strong execution proof.
 * Used by the learning save gate — only save learnings when we have
 * concrete execution evidence, not just UI presence.
 */
export const isStrongExecution = (e: EvidenceArtifact): boolean =>
  e.strength === 'strong' && (e.stage === 'execution_succeeded' || e.stage === 'real_output_observed');

/**
 * Classifies a page's interactive elements into INPUT / ACTION / NAVIGATION buckets.
 * Used by the Judge to detect "stale UI" pages with hardcoded content and no real interactivity.
 *
 * - INPUT: things you can FILL (textbox, searchbox, combobox, slider, spinbutton)
 * - ACTION: things you can DO (button, checkbox, radio, switch)
 * - NAVIGATION: things that move between pages (link, tab, menuitem, option)
 *
 * Stale UI detection is conservative — "no inputs" alone isn't enough;
 * action/navigation density and network activity are also considered.
 */
export interface InteractivityAnalysis {
  /** Count of fillable elements (textbox, searchbox, combobox, slider, spinbutton). */
  inputCount: number;
  /** Count of actionable elements (button, checkbox, radio, switch). */
  actionCount: number;
  /** Count of navigation elements (link, tab, menuitem, option). */
  navigationCount: number;
  /** Sum of all three buckets. */
  totalInteractive: number;
}

/** ARIA roles representing INPUT elements — things users FILL with data. */
const INPUT_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'slider', 'spinbutton']);

/** ARIA roles representing ACTION elements — things users DO (not navigate). */
const ACTION_ROLES = new Set(['button', 'checkbox', 'radio', 'switch']);

/** ARIA roles representing NAVIGATION — just moving between pages/tabs. */
const NAVIGATION_ROLES = new Set(['link', 'tab', 'menuitem', 'option']);

/**
 * Compute the interactivity analysis from a refs Map (from `SnapshotResult.refs`).
 * Pure classification of existing snapshot data — no LLM calls.
 */
export const analyzeInteractivity = (refs: Map<string, RefEntry>): InteractivityAnalysis => {
  let inputCount = 0;
  let actionCount = 0;
  let navigationCount = 0;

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
};

/**
 * Deterministic analysis of the website before any LLM calls.
 * Extracted by `runPreflight()` to give the Strategist useful context.
 */
export interface PreflightReport {
  /** Framework hints: "Next.js", "React", "Vue", etc. */
  techSignals: string[];
  /** All `<a>` hrefs from `<nav>` elements. */
  navLinks: string[];
  /** All `<a>` hrefs from `<footer>` elements. */
  footerLinks: string[];
  /** HEAD request results for common API paths. */
  knownEndpoints: { url: string; status: number }[];
  /** Auth wall hints: "cloudflare", "wallet-connect", "login-form", etc. */
  authHints: string[];
  /** Whether the site is behind a Cloudflare challenge. */
  cloudflare: boolean;
}

/**
 * A persisted learning from a past investigation.
 * Loaded by the Strategist to inform future strategies.
 * Scored with decay on failure, pruned when score drops too low.
 */
export interface Learning {
  id: string;
  /** ISO timestamp of when this learning was created. */
  created: string;
  /** Quality score — starts at 1.0, decays on failure. */
  score: number;
  /** Generic pattern description (not site-specific). */
  site_pattern: string;
  /** What problem was encountered. */
  obstacle: string;
  /** How it was solved. */
  solution: string;
  /** Concrete proof that the solution worked. */
  proof_sketch: string;
  /** Keywords for matching against future claims. */
  claim_keywords: string[];
  /** How many times this learning was retrieved. */
  times_used: number;
  /** How many times it led to a successful verdict. */
  times_succeeded: number;
}

/** Response from the Opus Advisor when the Investigator is stuck. */
export interface OpusResponse {
  /** What to try next. */
  strategy: string;
  /** Specific actions to take. */
  steps: string[];
  /** Advisory verdict — the Judge makes the final decision. */
  verdict_recommendation: ClaimStatus | null;
  /** Why this approach should work. */
  reasoning: string;
  /** Whether this strategy is worth saving as a learning. */
  learnable: boolean;
  /** Generic pattern description for the learning. */
  learning_summary: string;
}

/** Output from the Judge agent. */
export interface JudgeVerdict {
  /**
   * The verdict from the LLM: verified, broken, larp, or retry.
   * Programmatic overrides in callJudge() may also set 'untestable' (e.g., auth-gated features).
   */
  status: 'verified' | 'broken' | 'larp' | 'retry' | 'untestable';
  /** Concise evidence summary (under 150 chars). */
  evidence: string;
  /** Nuance: "fully functional", "exists but broken", etc. */
  detail: string;
  /** If retry: specific instructions for the Investigator. */
  feedback?: string;
}

/**
 * Result of verifying a single claim (internal — includes learning metadata and token usage).
 * This is the per-claim counterpart to the aggregate `VerificationResult`.
 */
export interface SingleClaimResult {
  /** The final verdict for this claim. */
  result: ClaimVerdict;
  /** Lanes assigned by the claim classifier. */
  claimTypes: ClaimType[];
  /** Terminal reason code used for metrics/analysis. */
  reasonCode: ClaimReasonCode;
  /** 0..1 confidence attached to terminal verdict. */
  confidence: number;
  /** Explicit unmet prerequisites (if any). */
  preconditionsMissing: string[];
  /** Whether the Opus Advisor was consulted. */
  opusUsed: boolean;
  /** Opus's response (if used). */
  opusResponse?: OpusResponse;
  /** All evidence gathered during investigation. */
  evidence: EvidenceArtifact[];
  /** Deterministic attempt counters. */
  stats: InvestigationStats;
  /** End-to-end claim latency in milliseconds. */
  durationMs: number;

  // --- Token usage breakdown ---
  /** Sonnet input tokens (investigator steps + strategist + judge). */
  sonnetInputTokens: number;
  sonnetOutputTokens: number;
  /** Opus Input Unlock: `callOpusInputUnlock` mini-loop. */
  opusUnlockInputTokens: number;
  opusUnlockOutputTokens: number;
  opusUnlockCalls: number;
  /** Opus Fallback: Sonnet timeout → Opus retry. */
  opusFallbackInputTokens: number;
  opusFallbackOutputTokens: number;
  opusFallbackCalls: number;
  /** Opus Advisor: `callOpusAdvisor` escalation. */
  opusAdvisorInputTokens: number;
  opusAdvisorOutputTokens: number;
  opusAdvisorCalls: number;
  /** Number of Sonnet API calls. */
  sonnetCalls: number;

  /** Which learning IDs were used during investigation. */
  usedLearningIds: string[];
  /** Whether the feature was behind an auth wall. */
  authBlocked?: boolean;
  /** Type of auth wall: "wallet-connect", "email-oauth", "paywall", "unknown". */
  authType?: string;
  /** Set when the investigation wallet was drained during this claim. */
  drainReport?: DrainReport;
}
