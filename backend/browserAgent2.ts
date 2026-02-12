// ============================================
// browserAgent2.ts — v2: Planner → Executor → Judge
// ============================================
// Verification agent v2 with evidence-based verification.
// 2-call architecture:
//   1. PLANNER: LLM sees screenshot + DOM + claims + archetype hints → JSON plan
//   2. EXECUTOR: Runs plan deterministically with browser primitives + output extraction
//   3. JUDGE: LLM sees artifacts + screenshot + archetype rules → per-claim verdicts
//
// Key improvements over initial v2:
// - Claim archetype system enforces evidence requirements per claim type
// - Output extraction pipeline (clipboard, toast, DOM, network)
// - Functional validation (HTTP + DOM check) replaces keyword matching
// - smartClick with target ranking (buttons > headings, action verbs boosted)
// - Post-judge enforcement: missing required evidence → downgrade to inconclusive

import Anthropic from "@anthropic-ai/sdk";
import fs from "fs";
import path from "path";
import { getPage, closePage } from "./browser";
import { ClaimVerification, VerificationResult, ClaimStatus, VerifyClaim } from "./types";
import { Page, BrowserContext } from "playwright";

// ============================================
// Constants
// ============================================
const PAGE_LOAD_TIMEOUT = 15_000;
const HTTP_GET_TIMEOUT = 5_000;

const anthropic = new Anthropic();
const VERBOSE = process.env.VERIFY_VERBOSE === "true";

// Sonnet 4.5 pricing ($/MTok)
const INPUT_COST_PER_MTOK = 3;
const OUTPUT_COST_PER_MTOK = 15;

// Patterns for noisy network URLs to exclude from capture
const NETWORK_URL_NOISE = [
  /\.(jpg|jpeg|png|gif|svg|webp|ico|woff2?|ttf|eot|mp4|mp3)(\?|$)/i,
  /infura\.io/i,
  /helius-rpc/i,
  /alchemy\.com/i,
  /metamask\.app/i,
  /walletconnect/i,
  /ipfs\.io/i,
  /s3\.amazonaws\.com/i,
  /(twitter|x)\.com/i,
  /pump\.fun/i,
  /cloudflare/i,
  /googleapis\.com/i,
  /playback\.studio/i,
  /apple-icon/i,
  /favicon/i,
  /thumbnail/i,
  /vtuber\.fun/i,
  /\.rpc\./i,
];
function isNoisyNetworkUrl(url: string): boolean {
  return NETWORK_URL_NOISE.some((p) => p.test(url));
}

// ============================================
// Types
// ============================================
interface PlanStep {
  op: "navigate" | "ensure_input" | "trigger_output" | "extract_output" | "validate_output" | "act" | "extract";
  targets?: string[];
  keywords?: string[];
  skill?: string;
  skill_params?: Record<string, string>;
  actions?: Array<{
    do: "click" | "type" | "scroll";
    target?: string;
    field?: string;
    value?: string;
  }>;
  what?: string[];
  near?: string;
  trigger_labels?: string[];
}

interface PlanOutput {
  steps: PlanStep[];
  stop_rules: string[];
}

interface ExtractedOutput {
  type: "url" | "embed" | "text";
  value: string;
  source: "clipboard" | "toast" | "dom" | "network";
}

interface ExecutorArtifact {
  type:
    | "page_visited"
    | "click"
    | "text"
    | "url_found"
    | "validation"
    | "error"
    | "input_filled"
    | "skill_result"
    | "extracted_output"
    | "output_validated";
  value: string;
  output?: ExtractedOutput;
}

interface ExecutorResult {
  status: "done" | "needs_replan";
  artifacts: ExecutorArtifact[];
  extracted_outputs: ExtractedOutput[];
  final_url: string;
  final_title: string;
  error?: string;
  elapsed_ms: number;
}

interface ExecutorSkill {
  name: string;
  description: string;
  params?: string[];
  execute: (params?: Record<string, string>) => Promise<string | null>;
}

interface JudgeVerdict {
  claim_index: number;
  status: ClaimStatus;
  evidence: string;
  confidence: number;
}

// ============================================
// Claim Archetype System
// ============================================
type ClaimArchetype =
  | "builder_outputs_url"
  | "interactive_feature"
  | "data_display"
  | "content_page"
  | "api_endpoint"
  | "generic";

interface ArchetypeRule {
  archetype: ClaimArchetype;
  match_keywords: string[];
  required_evidence: string[];
  planner_hint: string;
  judge_hard_rule: string;
}

const ARCHETYPES: ArchetypeRule[] = [
  {
    archetype: "builder_outputs_url",
    match_keywords: ["widget", "overlay", "browser source", "obs", "embed", "generator", "builder", "template library"],
    required_evidence: ["extracted_output"],
    planner_hint:
      "BUILDER claim — follow this exact sequence:\n1. navigate: click nav item like 'Widgets' or 'Templates'\n2. act: click 'Browse Templates' or gallery entry button (REQUIRED separate step)\n3. act: click 'first item' (generic — do NOT use specific names, gallery content changes)\n4. ensure_input: if token/address input visible, use live_solana_token skill\n5. trigger_output: Copy URL / Get Link / Embed / Export\n6. extract_output\n7. validate_output\nDo NOT skip steps 2-3. Plan 5-8 steps.",
    judge_hard_rule:
      "BUILDER: MUST have extracted_output artifact (URL/embed from clipboard/toast/DOM). Seeing a 'Copy URL' button or template gallery alone is NOT sufficient — verdict MUST be inconclusive without an actual extracted output.",
  },
  {
    archetype: "interactive_feature",
    match_keywords: [
      "swap",
      "trade",
      "bridge",
      "stake",
      "staking",
      "liquidity",
      "pool",
      "farm",
      "yield",
      "lend",
      "borrow",
      "mint",
      "deposit",
      "withdraw",
    ],
    required_evidence: ["click", "input_filled"],
    planner_hint:
      "INTERACTIVE claim: navigate to feature page → look for functional UI (inputs, selectors, submit buttons) → ensure_input if needed → act to test the UI.",
    judge_hard_rule:
      "INTERACTIVE: Requires working UI on the feature's OWN page. Input fields, token selectors, or config controls present = verified. Marketing description on homepage alone = inconclusive.",
  },
  {
    archetype: "data_display",
    match_keywords: [
      "chart",
      "tracker",
      "portfolio",
      "dashboard",
      "analytics",
      "leaderboard",
      "price",
      "market cap",
      "volume",
      "stats",
    ],
    required_evidence: ["text"],
    planner_hint: "DATA claim: navigate to feature page → extract text near relevant data (numbers, charts, tables).",
    judge_hard_rule:
      "DATA: Requires live/real data on the feature page. Static placeholder or sample data = inconclusive.",
  },
  {
    archetype: "content_page",
    match_keywords: ["docs", "documentation", "blog", "about", "faq", "guide", "tutorial", "whitepaper"],
    required_evidence: ["page_visited"],
    planner_hint: "CONTENT claim: navigate to the page and verify it exists with substantive content.",
    judge_hard_rule: "CONTENT: Page must exist with real content. 'Coming soon' or empty = unverified.",
  },
  {
    archetype: "api_endpoint",
    match_keywords: ["api", "endpoint", "sdk", "webhook", "rest api", "graphql"],
    required_evidence: ["skill_result"],
    planner_hint:
      "API claim: if a public endpoint is mentioned, use ensure_input with http_get skill. Otherwise navigate to API docs.",
    judge_hard_rule: "API: Requires successful http_get result or documented API page with endpoints listed.",
  },
  {
    archetype: "generic",
    match_keywords: [],
    required_evidence: [],
    planner_hint: "Navigate to the relevant feature page and gather evidence.",
    judge_hard_rule: "Require evidence from the feature's own page. Marketing text alone is insufficient.",
  },
];

function classifyClaim(claim: string): ArchetypeRule {
  const lower = claim.toLowerCase();
  for (const rule of ARCHETYPES) {
    if (rule.archetype === "generic") continue;
    if (rule.match_keywords.some((kw) => lower.includes(kw))) return rule;
  }
  return ARCHETYPES.find((r) => r.archetype === "generic")!;
}

// ============================================
// VerifyLogger (duplicated from v1 to keep v1 untouched)
// ============================================
class VerifyLogger {
  private lines: string[] = [];
  private file: string;
  private startTime: number;

  constructor(url: string) {
    const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const host = new URL(url.startsWith("http") ? url : "https://" + url).hostname.replace(/\./g, "-");
    const logsDir = path.resolve(__dirname, "..", "logs");
    if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });
    this.file = path.join(logsDir, `verify-v2-${host}-${ts}.log`);
    this.startTime = Date.now();
    this.log(`=== Verification Log (v2): ${url} ===`);
    this.log(`Started: ${new Date().toISOString()}`);
    this.log("");
  }

  log(text: string) {
    const elapsed = ((Date.now() - this.startTime) / 1000).toFixed(1);
    const line = `[${elapsed}s] ${text}`;
    this.lines.push(line);
    if (VERBOSE) console.log(line);
  }

  section(title: string) {
    this.lines.push("");
    this.lines.push(`${"=".repeat(60)}`);
    this.lines.push(`  ${title}  (${((Date.now() - this.startTime) / 1000).toFixed(1)}s elapsed)`);
    this.lines.push(`${"=".repeat(60)}`);
    this.lines.push("");
  }

  flush() {
    try {
      fs.writeFileSync(this.file, this.lines.join("\n") + "\n");
      console.log(`[Verify-v2] Full log written to: ${this.file}`);
    } catch (err: any) {
      console.error(`[Verify-v2] Failed to write log: ${err.message}`);
    }
  }
}

// ============================================
// Skills Registry
// ============================================
const EXECUTOR_SKILLS: ExecutorSkill[] = [
  {
    name: "live_solana_token",
    description: "Get a currently live Solana token CA from pump.fun for testing crypto features",
    execute: async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), HTTP_GET_TIMEOUT);
      try {
        const res = await fetch(
          "https://frontend-api-v3.pump.fun/coins/search-unrestricted?limit=1&offset=0&includeNsfw=false&order=desc&currentlyLive=true&sort=featured",
          {
            signal: controller.signal,
            headers: {
              accept: "*/*",
              origin: "https://pump.fun",
              "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
            },
          },
        );
        clearTimeout(timeout);
        if (!res.ok) return null;
        const data = await res.json();
        const token = Array.isArray(data) ? data[0] : data;
        return token?.mint || null;
      } catch {
        clearTimeout(timeout);
        return null;
      }
    },
  },
  {
    name: "http_get",
    description: "Fetch JSON from a public API URL",
    params: ["url"],
    execute: async (p) => {
      if (!p?.url) return null;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), HTTP_GET_TIMEOUT);
      try {
        const parsed = new URL(p.url);
        if (!["http:", "https:"].includes(parsed.protocol)) return null;
        const res = await fetch(p.url, { signal: controller.signal });
        clearTimeout(timeout);
        const body = await res.text();
        return body.slice(0, 4000);
      } catch {
        clearTimeout(timeout);
        return null;
      }
    },
  },
];

function buildSkillsDescription(): string {
  return EXECUTOR_SKILLS.map((s) => {
    const paramStr = s.params ? `(${s.params.join(", ")})` : "";
    return `- ${s.name}${paramStr}: ${s.description}`;
  }).join("\n");
}

// ============================================
// Prompts
// ============================================
const PLANNER_PROMPT = `You are a web verification planner. Output a JSON plan for a browser executor.

Operations:
- navigate: Click nav items to reach feature page. targets=link texts to try, keywords=fallback search terms.
- ensure_input: Fetch test data + fill input. skill=skill_name, actions=[{do:"type",field,value}]. value supports {{skill.name}}.
- trigger_output: Click output buttons. trigger_labels=["Copy URL","Export","Get Link","Add to OBS","Embed","Copy"].
- extract_output: Read output from clipboard/toast/DOM/network. Run AFTER trigger_output.
- validate_output: Open extracted URL in new tab, confirm it loads.
- act: Browser actions. actions=[{do:"click"|"type"|"scroll",target?,field?,value?}].
- extract: Read page text/urls. what=["text"|"urls"|"toast"], near=optional scope.

Available skills:
${buildSkillsDescription()}
Reference skill results as {{skill.skill_name}}.

Rules:
1. ALWAYS navigate to feature page first
2. No wait steps — executor handles timing
3. 3-8 steps max
4. Output ONLY JSON: {"steps":[...],"stop_rules":[...]}`;

const JUDGE_PROMPT = `You are a claim verification judge. Given claims, executor artifacts, and a screenshot, output verdicts.

Output JSON array: [{"claim_index":0,"status":"verified|unverified|inconclusive","evidence":"under 100 chars","confidence":0.0-1.0}]

Hard rules:
1. Functional artifacts (extracted URLs, validated outputs, filled inputs) > UI descriptions
2. Marketing text alone = inconclusive, NOT verified
3. Auth walls = inconclusive
4. "Coming soon" = unverified
5. Apply archetype rules below for each claim`;

// ============================================
// Utility functions
// ============================================
async function takeScreenshot(page: Page): Promise<string> {
  const buffer = await page.screenshot({ type: "jpeg", quality: 50 });
  return buffer.toString("base64");
}

async function isCloudflareBlocked(page: Page): Promise<boolean> {
  const title = await page.title();
  return title.toLowerCase().includes("just a moment");
}

function parseStrictJSON<T>(raw: string): T {
  let cleaned = raw.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\s*\n?/, "").replace(/\n?```\s*$/, "");
  }

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Find the first JSON object/array and use bracket-counting to find its end
    const firstBrace = cleaned.search(/[{[]/);
    if (firstBrace === -1) throw new Error("No JSON object found in response");

    const opener = cleaned[firstBrace];
    const closer = opener === "{" ? "}" : "]";

    // Count brackets to find the matching closer (handles text after JSON)
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let i = firstBrace; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (escape) {
        escape = false;
        continue;
      }
      if (ch === "\\") {
        escape = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === opener) depth++;
      if (ch === closer) {
        depth--;
        if (depth === 0) {
          const repaired = cleaned.slice(firstBrace, i + 1);
          return JSON.parse(repaired) as T;
        }
      }
    }

    // Fallback: try lastIndexOf
    const lastBrace = cleaned.lastIndexOf(closer);
    if (lastBrace > firstBrace) {
      const repaired = cleaned.slice(firstBrace, lastBrace + 1);
      return JSON.parse(repaired) as T;
    }

    throw new Error("Could not parse JSON from response");
  }
}

// ============================================
// extractLightDOM — compact DOM summary (top 15, role tags)
// ============================================
async function extractLightDOM(page: Page): Promise<string> {
  return page.evaluate(`
    (() => {
      const r = [];
      r.push("Page: " + document.title.slice(0, 60));
      r.push("URL: " + location.href);

      // Nav labels (deduped, max 10)
      const navSet = new Set();
      document.querySelectorAll("nav a, nav button").forEach(el => {
        const t = (el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 40);
        if (t && navSet.size < 10) navSet.add(t);
      });
      if (navSet.size > 0) r.push("Nav: " + Array.from(navSet).join(" | "));

      // Top 15 visible clickables with role info
      const clickables = [];
      const seen = new Set();
      const els = document.querySelectorAll("a, button, [role='button'], [onclick]");
      for (const el of els) {
        if (clickables.length >= 15) break;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.top > window.innerHeight * 1.5) continue;
        const text = (el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 50);
        if (!text || seen.has(text)) continue;
        seen.add(text);
        const tag = el.tagName.toLowerCase();
        clickables.push((tag === "button" ? "[btn] " : "[lnk] ") + text);
      }
      if (clickables.length > 0) r.push("Click: " + clickables.join(" | "));

      // Inputs (max 8)
      const inputs = [];
      document.querySelectorAll("input:not([type='hidden']), textarea").forEach(el => {
        if (inputs.length >= 8) return;
        const p = el.getAttribute("placeholder") || el.getAttribute("aria-label") || el.getAttribute("type") || "input";
        if (!inputs.includes(p)) inputs.push(p);
      });
      if (inputs.length > 0) r.push("In: " + inputs.join(" | "));

      return r.join("\\n");
    })()
  `) as Promise<string>;
}

// ============================================
// smartClick — ranked target selection
// ============================================
async function smartClick(
  page: Page,
  target: string,
  claimKeywords?: string[],
): Promise<{ success: boolean; clicked: string; ambiguous?: boolean }> {
  // Evaluate all matching candidates and score them
  const escapedTarget = target.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const kwsJson = claimKeywords ? JSON.stringify(claimKeywords) : "null";

  const candidates = (await page.evaluate(`
    ((target, claimKws) => {
      const actionVerbs = ["copy","get","create","generate","launch","start","open","add","export","embed","deploy","connect","swap","stake","bridge","buy","sell","mint","browse","build"];
      const targetLower = target.toLowerCase();
      const results = [];

      const els = document.querySelectorAll("a, button, [role='button'], [role='link'], [onclick], [tabindex='0']");
      for (const el of els) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.top < -100 || rect.top > window.innerHeight * 2) continue;

        const text = (el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 80);
        if (!text || text.length < 2) continue;

        const textLower = text.toLowerCase();
        if (!textLower.includes(targetLower)) continue;

        let score = 0;
        const tag = el.tagName.toLowerCase();
        const role = el.getAttribute("role") || "";

        // Role/tag scoring
        if (tag === "button" || role === "button") score += 30;
        else if (tag === "a" || role === "link") score += 25;
        if (el.closest("nav")) score -= 10;
        if (tag === "h1" || tag === "h2" || tag === "h3") score -= 20;
        if (tag === "p" || tag === "span" || tag === "div") {
          if (!role) score -= 15;
        }

        // Action verb bonus
        if (actionVerbs.some(v => textLower.includes(v))) score += 20;

        // Exact match bonus
        if (textLower === targetLower) score += 40;

        // Short text = likely a button
        if (text.length < 30) score += 10;

        // Claim keyword proximity
        if (claimKws) {
          for (const kw of claimKws) {
            if (textLower.includes(kw.toLowerCase())) score += 15;
          }
        }

        // In viewport bonus
        if (rect.top >= 0 && rect.top <= window.innerHeight) score += 10;

        results.push({ text, score });
      }

      return results.sort((a, b) => b.score - a.score).slice(0, 5);
    })("${escapedTarget}", ${kwsJson})
  `)) as Array<{ text: string; score: number }>;

  if (candidates.length === 0) {
    return { success: false, clicked: "" };
  }

  const ambiguous = candidates.length > 1 && candidates[0].score - candidates[1].score < 15;
  const best = candidates[0];

  // Try to click the top candidate — role-based first, then text fallback
  const strategies = [
    () => page.getByRole("button", { name: best.text }).first(),
    () => page.getByRole("link", { name: best.text }).first(),
    () => page.getByText(best.text, { exact: false }).first(),
    () => page.locator(`[aria-label*="${escapedTarget}" i]`).first(),
  ];

  for (const getLocator of strategies) {
    try {
      const loc = getLocator();
      await loc.click({ timeout: 3000 });
      await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(1000); // give SPAs time to render new content
      return { success: true, clicked: best.text, ambiguous };
    } catch {
      continue;
    }
  }

  return { success: false, clicked: "", ambiguous };
}

// ============================================
// smartType — robust input fill with fallback chain
// ============================================
async function smartType(page: Page, field: string, text: string): Promise<{ success: boolean; message: string }> {
  const strategies = [
    () => page.getByPlaceholder(field, { exact: false }).first(),
    () => page.getByLabel(field, { exact: false }).first(),
    () => page.locator("input, textarea").filter({ hasText: field }).first(),
    () => page.locator(`input[placeholder*="${field}" i], textarea[placeholder*="${field}" i]`).first(),
    // Fallback: try the first visible text input on the page
    () => page.locator('input[type="text"], input:not([type]), textarea').first(),
  ];

  for (const getLocator of strategies) {
    try {
      const loc = getLocator();
      if ((await loc.count()) === 0) continue;
      await loc.fill(text, { timeout: 3000 });
      await page.waitForTimeout(500);
      return { success: true, message: `Typed "${text}" into "${field}"` };
    } catch {
      continue;
    }
  }

  return { success: false, message: `Could not find input field "${field}"` };
}

// ============================================
// dismissOverlays — auto-dismiss cookie banners, modals
// ============================================
async function dismissOverlays(page: Page): Promise<void> {
  const dismissTexts = ["Accept", "Accept All", "Accept all cookies", "Got it", "I agree", "Close", "Dismiss", "OK"];
  for (const text of dismissTexts) {
    try {
      const loc = page.getByText(text, { exact: false }).first();
      if ((await loc.count()) > 0) {
        await loc.click({ timeout: 1000 });
        await page.waitForTimeout(200);
        return;
      }
    } catch {
      continue;
    }
  }

  const selectors = [
    '[class*="cookie"] button',
    '[class*="consent"] button',
    '[aria-label*="close" i]',
    '[class*="modal"] [class*="close"]',
    'button[class*="dismiss"]',
  ];
  for (const sel of selectors) {
    try {
      const loc = page.locator(sel).first();
      if ((await loc.count()) > 0) {
        await loc.click({ timeout: 1000 });
        await page.waitForTimeout(200);
        return;
      }
    } catch {
      continue;
    }
  }
}

// ============================================
// extractArtifacts — read data from the page (for generic "extract" op)
// ============================================
async function extractArtifacts(page: Page, what: string[], near?: string): Promise<ExecutorArtifact[]> {
  const artifacts: ExecutorArtifact[] = [];
  const escapedNear = near ? JSON.stringify(near) : "null";

  for (const kind of what) {
    if (kind === "urls") {
      try {
        const urls = (await page.evaluate(`
          (() => {
            const near = ${escapedNear};
            let scope = document.body;
            if (near) {
              const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
              let node;
              while ((node = walker.nextNode())) {
                if (node.textContent && node.textContent.includes(near)) {
                  scope = node.parentElement?.closest("div, section, article, main") || document.body;
                  break;
                }
              }
            }
            const links = Array.from(scope.querySelectorAll("a[href]"))
              .map(a => a.href)
              .filter(h => h.startsWith("http"))
              .slice(0, 10);
            const textUrls = (scope.innerText || "").match(/https?:\\/\\/[^\\s"'<>]+/g) || [];
            return [...new Set([...links, ...textUrls])].slice(0, 15);
          })()
        `)) as string[];
        for (const u of urls) {
          artifacts.push({ type: "url_found", value: u });
        }
      } catch {
        /* ignore */
      }
    }

    if (kind === "text") {
      try {
        const text = (await page.evaluate(`
          (() => {
            const near = ${escapedNear};
            if (!near) return (document.body.innerText || "").slice(0, 3000);
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            let node;
            while ((node = walker.nextNode())) {
              if (node.textContent && node.textContent.includes(near)) {
                const container = node.parentElement?.closest("div, section, article, main") || node.parentElement;
                return (container?.innerText || "").slice(0, 2000);
              }
            }
            return "Text near '" + near + "' not found.";
          })()
        `)) as string;
        artifacts.push({ type: "text", value: text });
      } catch {
        /* ignore */
      }
    }

    if (kind === "toast") {
      try {
        const toasts = (await page.evaluate(`
          (() => {
            const sels = '[role="alert"], [class*="toast"], [class*="snackbar"], [class*="notification"]';
            return Array.from(document.querySelectorAll(sels))
              .map(el => (el.textContent || "").trim())
              .filter(t => t.length > 0)
              .slice(0, 5);
          })()
        `)) as string[];
        for (const t of toasts) {
          artifacts.push({ type: "text", value: `[toast] ${t}` });
        }
      } catch {
        /* ignore */
      }
    }
  }

  return artifacts;
}

// ============================================
// extractOutputArtifacts — 4-source output extraction pipeline
// ============================================
async function extractOutputArtifacts(
  page: Page,
  capturedNetworkUrls: string[],
  siteUrl: string,
  vlog: VerifyLogger,
): Promise<ExtractedOutput[]> {
  const outputs: ExtractedOutput[] = [];
  const currentPageUrl = page.url();

  // Helper: check if a URL is just the site base URL or current page
  const isSiteBaseUrl = (url: string): boolean => {
    try {
      const u = new URL(url);
      const site = new URL(siteUrl.startsWith("http") ? siteUrl : "https://" + siteUrl);
      // Same origin + root path = just the homepage
      if (u.origin === site.origin && (u.pathname === "/" || u.pathname === "")) return true;
      // Same as current page URL
      if (url === currentPageUrl) return true;
      return false;
    } catch {
      return false;
    }
  };

  // Source 1: Clipboard
  try {
    const clipText = await page.evaluate(`
      (async () => {
        try { return await navigator.clipboard.readText(); }
        catch { return null; }
      })()
    `);
    if (clipText && typeof clipText === "string" && clipText.length > 5) {
      const urlMatch = clipText.match(/https?:\/\/[^\s"'<>]+/);
      if (urlMatch) {
        if (isSiteBaseUrl(urlMatch[0])) {
          vlog.log(`      [clipboard] skipped: URL is site homepage (${urlMatch[0]})`);
        } else {
          outputs.push({ type: "url", value: urlMatch[0], source: "clipboard" });
        }
      } else if (clipText.includes("<iframe") || clipText.includes("<script")) {
        outputs.push({ type: "embed", value: clipText.slice(0, 500), source: "clipboard" });
      } else {
        outputs.push({ type: "text", value: clipText.slice(0, 500), source: "clipboard" });
      }
    }
  } catch {
    /* clipboard not available */
  }

  // Source 2: Toast/modal scan
  try {
    const toastData = (await page.evaluate(`
      (() => {
        const sels = '[role="alert"], [class*="toast"], [class*="snackbar"], [class*="notification"], [class*="popup"], [class*="copied"]';
        const els = document.querySelectorAll(sels);
        const results = [];
        for (const el of els) {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          const text = (el.innerText || "").trim();
          if (!text) continue;
          const urlMatch = text.match(/https?:\\/\\/[^\\s"'<>]+/);
          if (urlMatch) results.push({ type: "url", value: urlMatch[0] });
          else if (text.length > 5) results.push({ type: "text", value: text.slice(0, 300) });
        }
        return results;
      })()
    `)) as Array<{ type: string; value: string }>;
    if (Array.isArray(toastData)) {
      for (const t of toastData) {
        outputs.push({ type: t.type as "url" | "text", value: t.value, source: "toast" });
      }
    }
  } catch {
    /* ignore */
  }

  // Source 3: DOM attribute scan (near output/preview/widget containers)
  try {
    const domUrls = (await page.evaluate(`
      (() => {
        const attrs = ["href", "data-url", "data-clipboard-text", "data-link", "src", "data-src", "data-embed-url"];
        const results = [];
        const seen = new Set();
        const scope = document.querySelector('[class*="output"], [class*="result"], [class*="preview"], [class*="widget"], [class*="embed"], [class*="copy"]') || document.body;
        for (const attr of attrs) {
          scope.querySelectorAll("[" + attr + "]").forEach(el => {
            const val = el.getAttribute(attr) || "";
            if (val.startsWith("http") && !seen.has(val) && val.length > 10) {
              seen.add(val);
              results.push(val);
            }
          });
        }
        // Check iframes
        scope.querySelectorAll("iframe[src]").forEach(el => {
          const src = el.getAttribute("src") || "";
          if (src.startsWith("http") && !seen.has(src)) {
            seen.add(src);
            results.push(src);
          }
        });
        return results.slice(0, 5);
      })()
    `)) as string[];
    if (Array.isArray(domUrls)) {
      for (const u of domUrls) {
        outputs.push({ type: "url", value: u, source: "dom" });
      }
    }
  } catch {
    /* ignore */
  }

  // Source 4: Network-captured URLs
  for (const u of capturedNetworkUrls) {
    if (!outputs.some((o) => o.value === u)) {
      outputs.push({ type: "url", value: u, source: "network" });
    }
  }

  vlog.log(`    extract_output: found ${outputs.length} output(s)`);
  for (const o of outputs) {
    vlog.log(`      [${o.source}] ${o.type}: ${o.value.slice(0, 100)}`);
  }

  return outputs;
}

// ============================================
// validateOutput — functional URL validation in new tab
// ============================================
async function validateOutput(
  output: ExtractedOutput,
  context: BrowserContext,
  siteUrl: string,
  vlog: VerifyLogger,
): Promise<{ valid: boolean; message: string }> {
  if (output.type === "embed") {
    const hasUrl = /https?:\/\//.test(output.value);
    const hasTag = /<iframe|<script/.test(output.value);
    return {
      valid: hasUrl && hasTag,
      message:
        hasUrl && hasTag ? "Embed code contains valid URL and HTML tag" : "Embed code missing URL or HTML structure",
    };
  }

  if (output.type !== "url") {
    return { valid: false, message: `Cannot validate non-URL output of type "${output.type}"` };
  }

  const url = output.value;
  try {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      return { valid: false, message: `Invalid scheme: ${parsed.protocol}` };
    }

    // Reject if URL is just the site homepage
    const siteUrlParsed = new URL(siteUrl.startsWith("http") ? siteUrl : "https://" + siteUrl);
    if (parsed.origin === siteUrlParsed.origin && (parsed.pathname === "/" || parsed.pathname === "")) {
      return { valid: false, message: `URL is the site homepage, not a specific output` };
    }

    const testPage = await context.newPage();
    try {
      const response = await testPage.goto(url, {
        waitUntil: "domcontentloaded",
        timeout: PAGE_LOAD_TIMEOUT,
      });

      const status = response?.status() || 0;
      if (status < 200 || status >= 400) {
        return { valid: false, message: `HTTP ${status} — page did not load` };
      }

      const bodyLength = (await testPage.evaluate("(document.body?.innerText || '').length")) as number;
      if (bodyLength < 10) {
        return { valid: false, message: `Page loaded but DOM is blank (${bodyLength} chars)` };
      }

      const title = await testPage.title();
      const titleLower = title.toLowerCase();
      if (titleLower.includes("login") || titleLower.includes("sign in") || titleLower.includes("sign up")) {
        return { valid: false, message: `Page redirected to login: "${title}"` };
      }
      if (titleLower.includes("not found") || titleLower.includes("404") || titleLower.includes("error")) {
        return { valid: false, message: `Page is error page: "${title}"` };
      }

      vlog.log(`    validate_output: HTTP ${status}, ${bodyLength} chars, title="${title}"`);
      return {
        valid: true,
        message: `URL loads: HTTP ${status}, ${bodyLength} chars, title="${title}"`,
      };
    } finally {
      await testPage.close();
    }
  } catch (err: any) {
    return { valid: false, message: `Failed to load URL: ${err.message}` };
  }
}

// ============================================
// runPlan — execute a plan without LLM calls
// ============================================
async function runPlan(
  page: Page,
  plan: PlanOutput,
  context: BrowserContext,
  capturedNetworkUrls: string[],
  siteUrl: string,
  vlog: VerifyLogger,
): Promise<ExecutorResult> {
  const start = Date.now();
  const artifacts: ExecutorArtifact[] = [];
  const extractedOutputs: ExtractedOutput[] = [];
  const skillResults = new Map<string, string>();
  let errors = 0;

  artifacts.push({ type: "page_visited", value: await page.url() });

  for (let i = 0; i < plan.steps.length; i++) {
    const step = plan.steps[i];
    vlog.log(`  Executor step ${i + 1}/${plan.steps.length}: op=${step.op}`);

    switch (step.op) {
      case "navigate": {
        // Try targets first, then keyword fallback
        let found = false;

        if (step.targets && step.targets.length > 0) {
          for (const target of step.targets) {
            const result = await smartClick(page, target);
            if (result.success) {
              vlog.log(`    Navigated: clicked "${result.clicked}"`);
              artifacts.push({ type: "click", value: result.clicked });
              artifacts.push({ type: "page_visited", value: await page.url() });
              found = true;
              break;
            }
          }
        }

        // Keyword fallback (absorbed from old discover op)
        if (!found && step.keywords && step.keywords.length > 0) {
          const clickables = (await page.evaluate(`
            (() => {
              const els = document.querySelectorAll("a, button, [role='button']");
              return Array.from(els).map(el => {
                const text = (el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 60);
                return text;
              }).filter(t => t.length > 0);
            })()
          `)) as string[];

          for (const kw of step.keywords) {
            const match = clickables.find((c) => c.toLowerCase().includes(kw.toLowerCase()));
            if (match) {
              const result = await smartClick(page, match);
              if (result.success) {
                vlog.log(`    Navigate (keyword fallback): clicked "${result.clicked}" (kw: ${kw})`);
                artifacts.push({ type: "click", value: result.clicked });
                artifacts.push({ type: "page_visited", value: await page.url() });
                found = true;
                break;
              }
            }
          }
        }

        if (!found) {
          const targets = [...(step.targets || []), ...(step.keywords || [])];
          vlog.log(`    Navigate failed: none of [${targets.join(", ")}] found`);
          artifacts.push({ type: "error", value: `Navigate failed: ${targets.join(", ")}` });
          errors++;
        }
        break;
      }

      case "ensure_input": {
        // 1. Fetch skill data if specified
        let inputValue = "";
        if (step.skill) {
          const skill = EXECUTOR_SKILLS.find((s) => s.name === step.skill);
          if (skill) {
            vlog.log(`    Fetching skill: ${step.skill}`);
            const result = await skill.execute(step.skill_params);
            if (result) {
              inputValue = result;
              skillResults.set(step.skill, result);
              vlog.log(`    Skill result: ${result.slice(0, 100)}`);
              artifacts.push({ type: "skill_result", value: `${step.skill}: ${result}` });
            } else {
              vlog.log(`    Skill returned null`);
              artifacts.push({ type: "error", value: `Skill ${step.skill} returned no data` });
              errors++;
            }
          }
        }

        // 2. Run type actions
        if (step.actions) {
          for (const action of step.actions) {
            if (action.do !== "type" || !action.field) continue;
            let value = action.value || inputValue;
            for (const [name, result] of skillResults) {
              // Match {{skill.name}}, {{name}}, {{name.property}}, {{skill.name.property}}
              const pattern = new RegExp(`\\{\\{(?:skill\\.)?${name}(?:\\.[^}]+)?\\}\\}`, "g");
              value = value.replace(pattern, result);
            }
            if (!value) {
              value = inputValue;
            }
            const result = await smartType(page, action.field, value);
            if (result.success) {
              vlog.log(`    Typed into "${action.field}": "${value.slice(0, 50)}"`);
              artifacts.push({ type: "input_filled", value: `${action.field}: ${value}` });
            } else {
              vlog.log(`    Type failed: ${result.message}`);
              artifacts.push({ type: "error", value: result.message });
              errors++;
            }
          }
        }
        break;
      }

      case "trigger_output": {
        const labels = step.trigger_labels || ["Copy URL", "Copy", "Get Link", "Export", "Embed", "Add to OBS"];
        let triggered = false;
        for (const label of labels) {
          const result = await smartClick(page, label);
          if (result.success) {
            vlog.log(`    Triggered output: clicked "${result.clicked}"`);
            artifacts.push({ type: "click", value: `trigger: ${result.clicked}` });
            triggered = true;
            await page.waitForTimeout(500); // let clipboard/toast populate
            break;
          }
        }
        if (!triggered) {
          vlog.log(`    Trigger failed: none of [${labels.join(", ")}] found`);
          artifacts.push({ type: "error", value: `No output trigger found: ${labels.join(", ")}` });
          errors++;
        }
        break;
      }

      case "extract_output": {
        const outputs = await extractOutputArtifacts(page, capturedNetworkUrls, siteUrl, vlog);
        for (const o of outputs) {
          artifacts.push({
            type: "extracted_output",
            value: `[${o.source}] ${o.type}: ${o.value.slice(0, 200)}`,
            output: o,
          });
          extractedOutputs.push(o);
        }
        if (outputs.length === 0) {
          vlog.log(`    extract_output: no outputs found`);
          artifacts.push({ type: "error", value: "No output artifacts extracted" });
          errors++;
        }
        break;
      }

      case "validate_output": {
        // Find the best extracted output to validate — prefer high-quality sources
        const sourcePriority: ExtractedOutput["source"][] = ["clipboard", "toast", "dom", "network"];
        let outputToValidate: ExtractedOutput | undefined;
        for (const src of sourcePriority) {
          outputToValidate = extractedOutputs.find((o) => o.type === "url" && o.source === src);
          if (outputToValidate) break;
        }
        if (!outputToValidate) {
          outputToValidate = extractedOutputs.find((o) => o.type === "embed");
        }

        if (!outputToValidate) {
          vlog.log(`    validate_output: no extracted URL/embed to validate`);
          artifacts.push({ type: "error", value: "No extracted URL/embed to validate" });
          errors++;
          break;
        }

        const result = await validateOutput(outputToValidate, context, siteUrl, vlog);
        vlog.log(`    validate_output: ${result.valid ? "PASS" : "FAIL"} — ${result.message}`);
        artifacts.push({
          type: "output_validated",
          value: `${result.valid ? "PASS" : "FAIL"}: ${result.message}`,
        });
        if (!result.valid) errors++;
        break;
      }

      case "act": {
        if (!step.actions || step.actions.length === 0) break;
        for (const action of step.actions) {
          let value = action.value || "";
          let target = action.target || "";
          for (const [name, result] of skillResults) {
            const pattern = new RegExp(`\\{\\{(?:skill\\.)?${name}(?:\\.[^}]+)?\\}\\}`, "g");
            value = value.replace(pattern, result);
            target = target.replace(pattern, result);
          }

          switch (action.do) {
            case "click": {
              const result = await smartClick(page, target);
              if (result.success) {
                vlog.log(`    Clicked: "${result.clicked}"`);
                artifacts.push({ type: "click", value: result.clicked });
              } else {
                // Fallback: try clicking the first visible card/tile/grid-item
                vlog.log(`    Click failed: "${target}" — trying card fallback`);
                let fallbackClicked = false;
                const cardSelectors = [
                  '[class*="card"]:not(nav *)',
                  '[class*="template"]:not(nav *)',
                  '[class*="item"]:not(nav *):not(li)',
                  '[class*="tile"]:not(nav *)',
                  ".grid > a, .grid > div",
                  '[class*="gallery"] > a, [class*="gallery"] > div',
                ];
                for (const sel of cardSelectors) {
                  try {
                    const loc = page.locator(sel).first();
                    if ((await loc.count()) > 0) {
                      const text = ((await loc.textContent()) || "").trim().replace(/\s+/g, " ").slice(0, 60);
                      await loc.click({ timeout: 3000 });
                      await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
                      await page.waitForTimeout(1000);
                      vlog.log(`    Fallback clicked: "${text}" (${sel})`);
                      artifacts.push({ type: "click", value: `fallback: ${text}` });
                      fallbackClicked = true;
                      break;
                    }
                  } catch {
                    continue;
                  }
                }
                if (!fallbackClicked) {
                  artifacts.push({ type: "error", value: `Click failed: ${target}` });
                  errors++;
                }
              }
              break;
            }
            case "type": {
              const field = action.field || "";
              const result = await smartType(page, field, value);
              if (result.success) {
                vlog.log(`    Typed into "${field}": "${value.slice(0, 50)}"`);
                artifacts.push({ type: "input_filled", value: `${field}: ${value}` });
              } else {
                vlog.log(`    Type failed: ${result.message}`);
                artifacts.push({ type: "error", value: result.message });
                errors++;
              }
              break;
            }
            case "scroll": {
              await page.evaluate("window.scrollBy(0, window.innerHeight)");
              await page.waitForTimeout(200);
              vlog.log(`    Scrolled down`);
              break;
            }
          }
        }
        break;
      }

      case "extract": {
        const what = step.what || ["text"];
        const extracted = await extractArtifacts(page, what, step.near);
        vlog.log(`    Extracted ${extracted.length} artifact(s)`);
        artifacts.push(...extracted);
        break;
      }
    }

    // Check stop rules against page content
    if (plan.stop_rules && plan.stop_rules.length > 0) {
      try {
        const pageText = (await page.evaluate("(document.body.innerText || '').slice(0, 2000)")) as string;
        const lower = pageText.toLowerCase();
        for (const rule of plan.stop_rules) {
          if (lower.includes(rule.toLowerCase())) {
            vlog.log(`    Stop rule triggered: "${rule}"`);
            artifacts.push({ type: "error", value: `Stop rule: ${rule}` });
            return {
              status: "needs_replan",
              artifacts,
              extracted_outputs: extractedOutputs,
              final_url: await page.url(),
              final_title: await page.title(),
              error: `Stop rule triggered: ${rule}`,
              elapsed_ms: Date.now() - start,
            };
          }
        }
      } catch {
        /* ignore */
      }
    }
  }

  const usefulArtifacts = artifacts.filter((a) => a.type !== "error" && a.type !== "page_visited").length;
  const status = errors > 0 && usefulArtifacts < 2 ? "needs_replan" : "done";

  return {
    status,
    artifacts,
    extracted_outputs: extractedOutputs,
    final_url: await page.url(),
    final_title: await page.title(),
    error: errors > 0 ? `${errors} error(s) during execution` : undefined,
    elapsed_ms: Date.now() - start,
  };
}

// ============================================
// callPlanner — LLM call to generate a plan
// ============================================
async function callPlanner(
  claims: VerifyClaim[],
  archetypes: ArchetypeRule[],
  dom: string,
  screenshot: string,
  prevError?: string,
): Promise<{ plan: PlanOutput; inputTokens: number; outputTokens: number }> {
  const claimsText = claims
    .map((c, i) => {
      const arch = archetypes[i];
      return `[${i}] ${c.claim}\n    ARCHETYPE: ${arch.planner_hint}`;
    })
    .join("\n");

  let userText = `Claims:\n${claimsText}\n\nDOM:\n${dom}`;
  if (prevError) {
    userText += `\n\nPrevious attempt failed: ${prevError}\nCreate a new plan that works around this.`;
  }

  const response = await anthropic.messages.create({
    model: "claude-sonnet-4-5-20250929",
    max_tokens: 400,
    system: PLANNER_PROMPT,
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: screenshot } },
          { type: "text", text: userText },
        ],
      },
    ],
  });

  const textBlock = response.content.find((b) => b.type === "text");
  const raw = textBlock && textBlock.type === "text" ? textBlock.text : "{}";
  const plan = parseStrictJSON<PlanOutput>(raw);

  if (!plan.steps || !Array.isArray(plan.steps)) {
    plan.steps = [];
  }
  if (!plan.stop_rules) {
    plan.stop_rules = [];
  }

  return {
    plan,
    inputTokens: response.usage?.input_tokens || 0,
    outputTokens: response.usage?.output_tokens || 0,
  };
}

// ============================================
// callJudge — LLM call to evaluate claims
// ============================================
async function callJudge(
  claims: VerifyClaim[],
  archetypes: ArchetypeRule[],
  artifacts: ExecutorArtifact[],
  screenshot: string,
  dom: string,
): Promise<{ verdicts: JudgeVerdict[]; inputTokens: number; outputTokens: number }> {
  const claimsText = claims.map((c, i) => `[${i}] ${c.claim}`).join("\n");

  const archetypeRules = claims
    .map((c, i) => {
      const arch = archetypes[i];
      return `Claim ${i} (${arch.archetype}): ${arch.judge_hard_rule}`;
    })
    .join("\n");

  const artifactSummary = artifacts
    .filter((a) => a.type !== "page_visited")
    .map((a) => `[${a.type}] ${a.value.slice(0, 200)}`)
    .join("\n");

  const userText = `Claims:\n${claimsText}\n\nArchetype rules:\n${archetypeRules}\n\nArtifacts:\n${artifactSummary}\n\nDOM:\n${dom}`;

  const response = await anthropic.messages.create({
    model: "claude-sonnet-4-5-20250929",
    max_tokens: 300,
    system: JUDGE_PROMPT,
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: screenshot } },
          { type: "text", text: userText },
        ],
      },
    ],
  });

  const textBlock = response.content.find((b) => b.type === "text");
  const raw = textBlock && textBlock.type === "text" ? textBlock.text : "[]";
  if (VERBOSE) console.log("[Judge raw]", raw.slice(0, 500));
  const verdicts = parseStrictJSON<JudgeVerdict[]>(raw);

  if (!Array.isArray(verdicts)) {
    return {
      verdicts: [],
      inputTokens: response.usage?.input_tokens || 0,
      outputTokens: response.usage?.output_tokens || 0,
    };
  }

  return {
    verdicts,
    inputTokens: response.usage?.input_tokens || 0,
    outputTokens: response.usage?.output_tokens || 0,
  };
}

// ============================================
// Main exported function: verifyClaims
// ============================================
export async function verifyClaims(claims: VerifyClaim[], websiteUrl: string): Promise<VerificationResult> {
  const startTime = Date.now();
  const vlog = new VerifyLogger(websiteUrl);
  vlog.log(`Claims to verify (${claims.length}):`);
  claims.forEach((c, i) => vlog.log(`  [${i}] "${c.claim}" — hint: "${c.verify}"`));

  // Classify claims into archetypes
  const archetypes = claims.map((c) => classifyClaim(c.claim));
  archetypes.forEach((a, i) => vlog.log(`  [${i}] archetype: ${a.archetype}`));

  const results: ClaimVerification[] = [];
  let stepsUsed = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let llmCalls = 0;

  let page: Page | null = null;
  let context: BrowserContext | null = null;

  try {
    // ---- URL validation ----
    const parsed = new URL(websiteUrl.startsWith("http") ? websiteUrl : "https://" + websiteUrl);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      return {
        verified: claims.map((c) => ({
          claim: c.claim,
          status: "inconclusive" as ClaimStatus,
          evidence: "Invalid URL scheme",
        })),
        stepsUsed: 0,
        totalTimeMs: Date.now() - startTime,
        error: "Invalid URL scheme — only http/https allowed",
      };
    }

    // ---- Launch browser ----
    console.log(`[Verify-v2] Starting for ${websiteUrl} with ${claims.length} claims`);
    const tBrowser = Date.now();
    const pageResult = await getPage();
    page = pageResult.page;
    context = pageResult.context;
    vlog.log(`Browser page ready (${Date.now() - tBrowser}ms)`);

    // Block fonts, media, off-domain images
    const targetHost = parsed.hostname;
    let blockedCount = 0;
    await page.route("**/*", (route) => {
      const type = route.request().resourceType();
      if (type === "font" || type === "media") {
        blockedCount++;
        return route.abort();
      }
      if (type === "image") {
        try {
          const imgHost = new URL(route.request().url()).hostname;
          if (!imgHost.includes(targetHost) && !targetHost.includes(imgHost)) {
            blockedCount++;
            return route.abort();
          }
        } catch {
          /* keep on parse failure */
        }
      }
      return route.continue();
    });

    // Network response listener — capture same-domain URLs from API responses
    const capturedNetworkUrls: string[] = [];
    page.on("response", async (response) => {
      try {
        const ct = response.headers()["content-type"] || "";
        if (ct.includes("json") && response.status() === 200) {
          const body = await response.text();
          const urls = body.match(/https?:\/\/[^\s"'<>\\]+/g);
          if (urls) {
            // Only keep URLs from the same domain (widget/embed URLs are typically same-origin)
            const filtered = urls.filter((u) => {
              try {
                const urlHost = new URL(u).hostname;
                return (urlHost.includes(targetHost) || targetHost.includes(urlHost)) && !isNoisyNetworkUrl(u);
              } catch {
                return false;
              }
            });
            capturedNetworkUrls.push(...filtered.slice(0, 3));
          }
        }
      } catch {
        /* ignore */
      }
    });

    // Navigate
    const tNav = Date.now();
    await page.goto(parsed.href, { waitUntil: "domcontentloaded", timeout: PAGE_LOAD_TIMEOUT });
    await page.addStyleTag({
      content:
        "*, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }",
    });
    await page.waitForTimeout(300);
    vlog.log(`Page loaded: ${parsed.href} (${Date.now() - tNav}ms, ${blockedCount} resources blocked)`);

    // ---- Cloudflare check ----
    if (await isCloudflareBlocked(page)) {
      console.log("[Verify-v2] Cloudflare challenge detected, aborting");
      return {
        verified: claims.map((c) => ({
          claim: c.claim,
          status: "inconclusive" as ClaimStatus,
          evidence: "Website is behind Cloudflare protection — could not access",
        })),
        stepsUsed: 0,
        totalTimeMs: Date.now() - startTime,
        error: "Website is behind Cloudflare protection",
      };
    }

    // ---- Dismiss overlays ----
    await dismissOverlays(page);

    // ---- Extract initial DOM + screenshot ----
    let [dom, screenshot] = await Promise.all([extractLightDOM(page), takeScreenshot(page)]);

    // ---- Planner → Executor loop (max 2 attempts) ----
    let execResult: ExecutorResult | null = null;
    let lastError: string | undefined;

    for (let attempt = 0; attempt < 2; attempt++) {
      vlog.section(`PLANNER CALL ${attempt + 1}`);
      const tPlan = Date.now();

      const planResult = await callPlanner(claims, archetypes, dom, screenshot, lastError);
      llmCalls++;
      totalInputTokens += planResult.inputTokens;
      totalOutputTokens += planResult.outputTokens;
      stepsUsed++;

      vlog.log(
        `Planner responded (${Date.now() - tPlan}ms, ${planResult.inputTokens} in + ${planResult.outputTokens} out tokens)`,
      );
      vlog.log(`Plan: ${JSON.stringify(planResult.plan, null, 2)}`);

      // Execute the plan
      vlog.section(`EXECUTOR (attempt ${attempt + 1})`);
      execResult = await runPlan(page, planResult.plan, context, capturedNetworkUrls, parsed.href, vlog);
      stepsUsed++;

      vlog.log(
        `Executor finished: status=${execResult.status}, ${execResult.artifacts.length} artifacts, ${execResult.extracted_outputs.length} outputs, ${execResult.elapsed_ms}ms`,
      );

      if (execResult.status === "done") break;

      // Replan: get fresh screenshot + DOM
      vlog.log(`Replanning (error: ${execResult.error})`);
      [dom, screenshot] = await Promise.all([extractLightDOM(page), takeScreenshot(page)]);
      lastError = execResult.error;
    }

    if (!execResult) {
      throw new Error("No executor result — planner loop did not execute");
    }

    // ---- Judge call ----
    vlog.section("JUDGE CALL");
    const tJudge = Date.now();

    // Reuse screenshot if executor didn't navigate away from initial page
    let finalScreenshot = screenshot;
    let finalDOM = dom;
    if (execResult.final_url !== parsed.href) {
      [finalDOM, finalScreenshot] = await Promise.all([extractLightDOM(page), takeScreenshot(page)]);
    }

    const judgeResult = await callJudge(claims, archetypes, execResult.artifacts, finalScreenshot, finalDOM);
    llmCalls++;
    totalInputTokens += judgeResult.inputTokens;
    totalOutputTokens += judgeResult.outputTokens;
    stepsUsed++;

    vlog.log(
      `Judge responded (${Date.now() - tJudge}ms, ${judgeResult.inputTokens} in + ${judgeResult.outputTokens} out tokens)`,
    );
    vlog.log(`Verdicts: ${JSON.stringify(judgeResult.verdicts, null, 2)}`);

    // ---- Archetype enforcement: post-judge override ----
    for (const verdict of judgeResult.verdicts) {
      if (verdict.status !== "verified") continue;
      if (verdict.claim_index < 0 || verdict.claim_index >= claims.length) continue;

      const arch = archetypes[verdict.claim_index];

      if (arch.archetype === "builder_outputs_url") {
        const hasExtractedOutput = execResult.artifacts.some((a) => a.type === "extracted_output");
        const hasValidatedOutput = execResult.artifacts.some(
          (a) => a.type === "output_validated" && a.value.startsWith("PASS"),
        );
        if (!hasExtractedOutput) {
          vlog.log(
            `  Archetype override: claim ${verdict.claim_index} downgraded verified → inconclusive (no extracted output)`,
          );
          verdict.status = "inconclusive";
          verdict.evidence = "Builder UI found but no output URL/embed was extracted. " + verdict.evidence;
          verdict.confidence = Math.min(verdict.confidence, 0.4);
        } else if (!hasValidatedOutput) {
          // Output was extracted but not validated — still accept but note it
          vlog.log(`  Note: claim ${verdict.claim_index} has extracted output but no validation`);
        }
      }

      if (arch.archetype === "interactive_feature") {
        const hasInteraction = execResult.artifacts.some((a) => a.type === "click" || a.type === "input_filled");
        const onFeaturePage = execResult.final_url !== parsed.href;
        if (!hasInteraction && !onFeaturePage) {
          vlog.log(
            `  Archetype override: claim ${verdict.claim_index} downgraded verified → inconclusive (no interaction on feature page)`,
          );
          verdict.status = "inconclusive";
          verdict.evidence = "No interactive UI tested on feature page. " + verdict.evidence;
          verdict.confidence = Math.min(verdict.confidence, 0.4);
        }
      }
    }

    // ---- Map verdicts to ClaimVerification[] ----
    for (const v of judgeResult.verdicts) {
      if (v.claim_index >= 0 && v.claim_index < claims.length) {
        const alreadyDone = results.some((r) => r.claim === claims[v.claim_index].claim);
        if (!alreadyDone) {
          results.push({
            claim: claims[v.claim_index].claim,
            status: v.status,
            evidence: v.evidence,
          });
        }
      }
    }
  } catch (err: any) {
    console.error("[Verify-v2] Verification error:", err.message);
    vlog.log(`ERROR: ${err.message}`);

    const verifiedLabels = new Set(results.map((r) => r.claim));
    for (const c of claims) {
      if (!verifiedLabels.has(c.claim)) {
        results.push({
          claim: c.claim,
          status: "inconclusive",
          evidence: `Verification interrupted: ${err.message}`,
        });
      }
    }

    const apiCost =
      (totalInputTokens / 1_000_000) * INPUT_COST_PER_MTOK + (totalOutputTokens / 1_000_000) * OUTPUT_COST_PER_MTOK;

    vlog.section("FINAL RESULTS (error path)");
    results.forEach((r) => vlog.log(`  ${r.status}: "${r.claim}" — ${r.evidence.slice(0, 200)}`));
    vlog.log(
      `\nCost: ${llmCalls} LLM calls, ${totalInputTokens} in + ${totalOutputTokens} out tokens, $${apiCost.toFixed(4)}`,
    );
    vlog.flush();

    return {
      verified: results,
      stepsUsed,
      totalTimeMs: Date.now() - startTime,
      apiCost,
      llmCalls,
      error: err.message,
    };
  } finally {
    if (context) {
      await closePage(context);
    }
  }

  // ---- Handle unresolved claims ----
  const verifiedLabels = new Set(results.map((r) => r.claim));
  for (const c of claims) {
    if (!verifiedLabels.has(c.claim)) {
      results.push({
        claim: c.claim,
        status: "inconclusive",
        evidence: "Agent did not find enough evidence to verify or refute this claim",
      });
    }
  }

  const totalMs = Date.now() - startTime;
  const apiCost =
    (totalInputTokens / 1_000_000) * INPUT_COST_PER_MTOK + (totalOutputTokens / 1_000_000) * OUTPUT_COST_PER_MTOK;
  console.log(
    `[Verify-v2] Done: ${stepsUsed} steps, ${totalMs}ms, ${results.length} claims, ${llmCalls} LLM calls, $${apiCost.toFixed(4)}`,
  );

  vlog.section("FINAL RESULTS");
  results.forEach((r) => vlog.log(`  ${r.status}: "${r.claim}" — ${r.evidence.slice(0, 200)}`));
  vlog.log(`\nTotal: ${stepsUsed} steps, ${totalMs}ms, ${results.length} claims`);
  vlog.log(
    `Cost: ${llmCalls} LLM calls, ${totalInputTokens} in + ${totalOutputTokens} out tokens, $${apiCost.toFixed(4)}`,
  );
  vlog.flush();

  return {
    verified: results,
    stepsUsed,
    totalTimeMs: totalMs,
    apiCost,
    llmCalls,
  };
}
