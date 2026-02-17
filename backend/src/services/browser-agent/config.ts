// ============================================
// config.ts — Constants, model IDs, pricing, and shared singletons
// ============================================
// All tunable parameters for the v3 multi-agent verification system.
// Imported by every other module in browserAgent3/.

import Anthropic from '@anthropic-ai/sdk';
import { existsSync } from 'fs';
import path from 'path';

// --- Step budgets ---
// Base steps every claim gets. The Investigator starts with this many turns.
export const BASE_STEPS = 10;

// Bonus steps granted in batches when the Investigator is making progress.
// Progress = new URL visited, new evidence reported, new interaction.
export const BONUS_BATCH = 2;

// Maximum total bonus steps (on top of BASE_STEPS). Prevents infinite loops.
export const MAX_BONUS = 10;

// Extra steps given after the Judge says "retry" with feedback.
export const JUDGE_RETRY_STEPS = 5;

// Extra steps given after Opus provides guidance.
export const OPUS_BONUS_STEPS = 5;

// If the Investigator produces no progress for this many consecutive steps, stop early.
export const NO_PROGRESS_LIMIT = 3;

// Maximum Opus steps during INPUT UNLOCK MODE.
// When an input gate is detected, Opus gets this many steps to fill the input
// and trigger the next action. After these steps (or on success), Sonnet resumes.
export const MAX_OPUS_INPUT_STEPS = 3;

// --- Timeouts ---
// Wall-clock timeout per claim. Even with steps remaining, stop after this.
export const CLAIM_TIMEOUT = 120_000; // 2 minutes

// Minimum claim timeout for dynamic time-budget allocation.
// Even with many claims remaining, each claim gets at least this much time.
export const MIN_CLAIM_TIMEOUT = 30_000; // 30 seconds

// Total timeout across ALL claims in a single verifyClaims() call.
export const TOTAL_TIMEOUT = 300_000; // 5 minutes

// Timeout for initial page load (domcontentloaded, not full page).
export const PAGE_LOAD_TIMEOUT = 15_000;

// Timeout for HTTP requests made by the http_request tool.
export const HTTP_TIMEOUT = 10_000;

// Timeout for each Sonnet API call (Investigator steps, Strategist, Judge).
export const STEP_TIMEOUT = 30_000;

// Timeout for Opus API calls (advisory escalation — Opus needs more time to think).
export const OPUS_TIMEOUT = 60_000;

// Minimum remaining wall-clock time required before attempting an Opus fallback
// after a Sonnet timeout. We need OPUS_TIMEOUT plus extra headroom so the claim
// still has time left for tool execution and Judge evaluation.
export const OPUS_FALLBACK_MIN_REMAINING_MS = OPUS_TIMEOUT + 15_000;

// Maximum number of characters for the aria snapshot YAML string.
// Large pages (e.g. DeFi dashboards with hundreds of token rows) can produce
// enormous snapshots. We truncate to this length and append a "[truncated]" marker.
// 4500 chars is roughly 1100–1400 tokens — fits comfortably alongside a screenshot.
// The investigator can always call snapshot_interactive for a fresh full snapshot if needed.
export const MAX_ARIA_SNAPSHOT_CHARS = 4500;

// Snapshots larger than this threshold get an extended Sonnet timeout (45s vs 30s).
// Large pages (DeFi dashboards, token lists) produce bigger payloads that take longer to process.
export const LARGE_SNAPSHOT_THRESHOLD = 4000;

// --- Model IDs ---
export const SONNET_MODEL = 'claude-sonnet-4-5-20250929';
export const OPUS_MODEL = 'claude-opus-4-6';

// --- Pricing ($ per million tokens) ---
export const SONNET_INPUT_COST = 3;
export const SONNET_OUTPUT_COST = 15;
export const OPUS_INPUT_COST = 15;
export const OPUS_OUTPUT_COST = 75;

// --- Learning system ---
// Maximum number of learnings stored. When full, lowest-scored is replaced.
export const MAX_LEARNINGS = 50;

// Path to the learnings JSON file (persists across runs).
const learningsCandidates = [
  path.resolve(process.cwd(), 'data', 'browser-agent-learnings.json'),
  path.resolve(process.cwd(), 'backend', 'data', 'browser-agent-learnings.json'),
];
export const LEARNINGS_FILE =
  learningsCandidates.find((candidate) => existsSync(path.dirname(candidate))) ?? learningsCandidates[0];

// Create the Anthropic client (reads ANTHROPIC_API_KEY from env).
export const anthropic = new Anthropic();

// Verbose logging: set VERIFY_VERBOSE=true in .env to also print to console.
export const VERBOSE = process.env.VERIFY_VERBOSE === 'true';

// --- Strategist experiment ---
// When true, skip the Strategist LLM call and pass raw preflight + learnings
// directly to the Investigator. Saves ~$0.022 + 12 seconds per claim.
// The Investigator already has a detailed system prompt with activation instructions,
// input acquisition ladder, and evidence rules — it just needs the site-specific
// context (nav links, endpoints, patterns) which preflight provides.
export const SKIP_STRATEGIST = true;

// --- Auth gate configuration ---
// When AUTH_ENABLED is true and the detected auth type is in AUTH_TYPES_ALLOWED,
// the Investigator will attempt to authenticate instead of early-stopping.
// Currently disabled — set to true when wallet-connect or login automation is implemented.
export const AUTH_ENABLED = false;
export const AUTH_TYPES_ALLOWED: string[] = []; // e.g., ["wallet-connect"] when ready

// --- Ref-based snapshot system ---
// Interactive ARIA roles that receive ref IDs in the snapshot.
// These are the elements the Investigator can click or type into.
// Non-interactive roles (heading, paragraph, img, list, navigation, etc.)
// do NOT get refs — they appear in the full snapshot but aren't targetable.
export const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'checkbox',
  'radio',
  'tab',
  'menuitem',
  'switch',
  'slider',
  'spinbutton',
  'option',
]);

// --- Parallel execution ---
// Controls the LLM request scheduler and claim pool. These two layers
// are independent: the pool controls how many claims run at once (browser tabs),
// the scheduler controls how many LLM API calls are in flight at once.

// Maximum concurrent LLM API calls dispatched to Anthropic.
// 3 = matches 3-claim parallel runs to reduce scheduler queue wait.
// Anthropic enforces RPM (requests per minute) and TPM (tokens per minute).
export const LLM_MAX_INFLIGHT = 3;

// Minimum delay (ms) between dispatching consecutive LLM calls.
// Smooths the request pattern to avoid burst detection.
export const LLM_BASE_SPACING = 300;

// Random jitter (ms) added to spacing (0 to this value).
// Prevents synchronized request waves when multiple claims dispatch simultaneously.
export const LLM_MAX_JITTER = 150;

// Maximum retries on 429 (rate limit) or 5xx (server error) before giving up.
export const LLM_MAX_RETRIES = 3;

// Delay (ms) between launching parallel claim pages.
// Prevents simultaneous page loads that could trigger bot detection.
export const CLAIM_STAGGER_MS = 200;

// --- Context pruning (investigator conversation history) ---
// The investigator's messages array grows ~2,500 tokens per step. Without
// pruning, step 6+ hits 17,000+ input tokens → 30+ second API responses.
// These constants control a two-phase pruning strategy:
//   Phase 1 (shrink): Replace DOM YAML and truncate old text in-place
//   Phase 2 (remove): Replace very old exchanges with a step log summary

// Messages to leave completely untouched. 6 messages ≈ 2 complete exchanges
// (each exchange = user context + assistant response + user tool results).
export const PRUNE_KEEP_RECENT = 6;

// Start Phase 1 (in-place shrinking) once this many messages accumulate.
export const PRUNE_SHRINK_AFTER = 6;

// Start Phase 2 (old message removal) once this many messages accumulate.
export const PRUNE_REMOVE_AFTER = 18;
