// ============================================
// config.ts — Constants, model IDs, pricing, and shared singletons
// ============================================
// All tunable parameters for the v3 multi-agent verification system.
// Imported by every other module in browserAgent3/.

import Anthropic from '@anthropic-ai/sdk';
import { existsSync } from 'fs';
import path from 'path';

function readPositiveIntEnv(name: string, fallback: number): number {
  const raw = Number.parseInt(process.env[name] || '', 10);
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return raw;
}

function readBoundedFloatEnv(name: string, fallback: number, min = 0, max = 1): number {
  const raw = Number.parseFloat(process.env[name] || '');
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, raw));
}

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

// If evidence gate minimums are not met and we have at least this much time left,
// run deterministic fallback macros before returning a terminal untestable verdict.
export const EVIDENCE_GATE_MIN_REMAINING_MS = 20_000;

// Realtime lane gate baseline: requires this observation window unless strong
// realtime proof is already present.
export const REALTIME_GATE_MIN_OBSERVATION_MS = 10_000;

// Realtime fallback needs a bit more than the observation window to execute the
// wait-and-observe macro and evaluate resulting evidence.
export const REALTIME_EVIDENCE_GATE_MIN_REMAINING_MS = REALTIME_GATE_MIN_OBSERVATION_MS + 2_000;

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
export const SONNET_MODEL = 'claude-sonnet-4-6';
export const OPUS_MODEL = 'claude-opus-4-6';

// --- Temperature controls (consistency tuning) ---
// Lower temperatures reduce run-to-run variance while preserving reasoning.
export const SONNET_STRATEGIST_TEMPERATURE = readBoundedFloatEnv('VERIFY_SONNET_STRATEGIST_TEMPERATURE', 0.15);
export const SONNET_INVESTIGATOR_TEMPERATURE = readBoundedFloatEnv('VERIFY_SONNET_INVESTIGATOR_TEMPERATURE', 0.2);
export const SONNET_JUDGE_TEMPERATURE = readBoundedFloatEnv('VERIFY_SONNET_JUDGE_TEMPERATURE', 0);
export const OPUS_ADVISOR_TEMPERATURE = readBoundedFloatEnv('VERIFY_OPUS_ADVISOR_TEMPERATURE', 0.2);
export const OPUS_INVESTIGATOR_TEMPERATURE = readBoundedFloatEnv('VERIFY_OPUS_INVESTIGATOR_TEMPERATURE', 0.2);
export const OPUS_INPUT_UNLOCK_TEMPERATURE = readBoundedFloatEnv('VERIFY_OPUS_INPUT_UNLOCK_TEMPERATURE', 0);

// --- Pricing ($ per million tokens) ---
export const SONNET_INPUT_COST = 3;
export const SONNET_OUTPUT_COST = 15;
export const OPUS_INPUT_COST = 15;
export const OPUS_OUTPUT_COST = 75;

// --- Cost governance ---
// Soft cap: disable expensive options (Opus escalation + optional retries).
export const VERIFY_COST_SOFT_CAP_USD = 0.5;
// Hard cap: stop remaining non-conclusive claims as untestable.
export const VERIFY_COST_HARD_CAP_USD = 0.7;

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

// Session transcript logging: writes a full per-run transcript to disk.
// Default is enabled so local debugging always has a single artifact.
// Set VERIFY_SESSION_LOGS=false to disable file transcripts.
export const VERIFY_SESSION_LOGS = process.env.VERIFY_SESSION_LOGS !== 'false';

// Directory for per-run verification transcript files.
// Always backend/logs regardless of cwd. __dirname points to the compiled
// .js location (backend/dist/services/browser-agent/), so we walk up to
// the backend root and into logs/.
export const VERIFY_SESSION_LOG_DIR = path.resolve(__dirname, '..', '..', '..', 'logs');

// --- Strategist experiment ---
// When true, skip the Strategist LLM call and pass raw preflight + learnings
// directly to the Investigator. Saves ~$0.022 + 12 seconds per claim.
// The Investigator already has a detailed system prompt with activation instructions,
// input acquisition ladder, and evidence rules — it just needs the site-specific
// context (nav links, endpoints, patterns) which preflight provides.
export const SKIP_STRATEGIST = true;

// --- Wallet infrastructure ---
// Whether wallet infrastructure is configured (both env vars present).
// Used by the orchestrator to skip wallet operations when not configured.
// Checked at module load time — if the env vars are set when the server starts,
// this will be true for the lifetime of the process.
// Placed here (above auth gate config) because AUTH_ENABLED depends on it.
export const WALLET_ENABLED = !!(process.env.HELIUS_RPC_URL && process.env.FUNDER_PRIVATE_KEY);

// --- Auth gate configuration ---
// When AUTH_ENABLED is true and the detected auth type is in AUTH_TYPES_ALLOWED,
// the Investigator will attempt to bypass the auth wall automatically (e.g. by
// calling connect_wallet). When false, the auth gate triggers early-stop.
export const AUTH_ENABLED = WALLET_ENABLED;
export const AUTH_TYPES_ALLOWED: string[] = WALLET_ENABLED ? ['wallet-connect'] : [];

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
export const LLM_MAX_INFLIGHT = readPositiveIntEnv('VERIFY_LLM_MAX_INFLIGHT', 3);

// Upper bound for claim pipeline parallelism (browser tabs in runClaimPool).
// Keeps multi-claim batches stable on heterogeneous sites.
export const MAX_CLAIM_CONCURRENCY = readPositiveIntEnv('VERIFY_MAX_CLAIM_CONCURRENCY', 3);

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

// --- Public contract feature flags ---
// When false: "untestable" is mapped to "inconclusive" for backward compatibility.
export const VERIFY_ENABLE_UNTESTABLE = process.env.VERIFY_ENABLE_UNTESTABLE !== 'false';
// When false: hide reasonCode/confidence/preconditionsMissing in API response payloads.
export const VERIFY_EXPOSE_EXTENDED_FIELDS = process.env.VERIFY_EXPOSE_EXTENDED_FIELDS !== 'false';

// --- Future workflow capability flags ---
// Account/login automation is not enabled in the current phase.
export const VERIFY_ENABLE_ACCOUNT_WORKFLOWS = process.env.VERIFY_ENABLE_ACCOUNT_WORKFLOWS === 'true';
// Synthetic data seeding is disabled by default for safety; future phase can enable.
export const VERIFY_ENABLE_SYNTHETIC_DATA_SEEDING = process.env.VERIFY_ENABLE_SYNTHETIC_DATA_SEEDING === 'true';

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

// --- Jupiter swap parameters ---
// Constants for the Jupiter V6 swap infrastructure (wallet-swap.ts).
// These control swap amounts, slippage tolerance, and priority fees.

// Minimum swap amount in SOL. Per locked decision: "0.005 SOL floor."
// This prevents the agent from making swaps so small that fees exceed value.
// 0.005 SOL = 5,000,000 lamports — enough to acquire a meaningful amount
// of most tokens while keeping individual swap exposure very low.
export const SWAP_FLOOR_SOL = 0.005;

// Slippage tolerance for token acquisition swaps (basis points).
// Per locked decision: "moderate (3-5%) to handle memecoins."
// 300 bps = 3% — the swap will fail if the price moves more than 3%
// between the quote and the execution. This is a good balance between
// executing successfully and not overpaying.
export const SWAP_DEFAULT_SLIPPAGE_BPS = 300;

// Slippage tolerance for selling tokens back to SOL (basis points).
// Higher than the acquisition slippage because we want sellback to succeed
// even if the token has moved against us. 500 bps = 5%.
// Per locked decision: "After testing, swap acquired tokens back to SOL."
export const SWAP_SELLBACK_SLIPPAGE_BPS = 500;

// Maximum priority fee in lamports for Jupiter swap transactions.
// Priority fees help transactions land faster during network congestion.
// 500,000 lamports = 0.0005 SOL — a reasonable max for a single swap.
// Jupiter's `prioritizationFeeLamports.priorityLevelWithMaxLamports` uses
// this as the ceiling; the actual fee may be lower based on network conditions.
export const SWAP_MAX_PRIORITY_FEE_LAMPORTS = 500_000;

// (WALLET_ENABLED is declared earlier in this file, above the auth gate config,
// because AUTH_ENABLED and AUTH_TYPES_ALLOWED depend on it at module load time.)

// --- Drain detection ---
// Tolerance buffer for drain detection (in lamports).
// Accounts for priority fees, rent deposits, ATA creation costs, and rounding
// that the approved-spend ledger can't perfectly track.
// 5,000,000 lamports = 0.005 SOL — enough for ~2 ATA rent deposits plus fees.
// If the actual balance drops below (expected - tolerance), it's a confirmed drain.
export const DRAIN_TOLERANCE_LAMPORTS = 5_000_000;
