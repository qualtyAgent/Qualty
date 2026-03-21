// ============================================
// utils/domSummary.ts — Aria snapshot with ref-based element targeting
// ============================================
// Captures the page's accessibility tree using Playwright's ariaSnapshot() API,
// then annotates interactive elements with ref IDs (e.g., [ref=@e1]).
//
// The ref system works like Vercel's agent-browser: each interactive element
// (button, link, textbox, etc.) gets a short ref ID that the Investigator
// can use in tool calls: click(ref: "@e3") instead of click(role: "button", text: "Connect Wallet").
//
// Three output formats:
// 1. full — Annotated YAML with [ref=@eN] markers. Sent on first visit or content change.
// 2. compactJSON — [{ref:"@e1", role:"link", name:"Widgets"}, ...]. Sent on repeat visits.
// 3. refs — Map<string, RefEntry> for resolving refs in click/typeText tool calls.
//
// A hash of the interactive elements enables SPA change detection:
// if the hash changes between steps (even on the same URL), the investigator
// gets a fresh full snapshot instead of just the compact JSON.

import { Page } from 'playwright';

import { INTERACTIVE_ROLES, MAX_ARIA_SNAPSHOT_CHARS } from '../config';
import { RefEntry, SnapshotResult } from '../types';

// Regex matching single-char mark lines. Playwright outputs unquoted single chars
// (`- mark: z`) and quoted chars (`- mark: "z"`), plus empty marks (`- mark`).
// Group 1 = indentation, Group 2 = quoted char, Group 3 = unquoted char.
const SINGLE_CHAR_MARK_REGEX = /^(\s*)- mark(?:: (?:"(.?)"|(\S)))?$/;

/**
 * Collapse consecutive runs of single-character `- mark:` lines into a single
 * `- text: "..."` line. Sites with typewriter animations wrap each character in
 * a `<mark>` tag, causing Playwright's aria snapshot to emit one YAML line per
 * character. This wastes hundreds of tokens and pushes real content (buttons,
 * links, headings) out of the snapshot budget.
 *
 * Rules:
 * - Runs of 3+ single-char marks → collapsed to `- text: "concatenated"`
 * - Runs of 1-2 marks → kept as-is (not worth collapsing)
 * - Empty marks (`- mark` with no value) → treated as spaces between words
 * - Multi-char marks (`- mark: "important"`) → never touched
 * - Indentation is preserved from the first mark in the run
 *
 * @param rawLines — lines of the raw aria snapshot YAML
 * @returns lines with single-char mark runs collapsed
 */
export const collapseMarkLines = (rawLines: string[]): string[] => {
  const result: string[] = [];
  let i = 0;

  while (i < rawLines.length) {
    const firstMatch = rawLines[i].match(SINGLE_CHAR_MARK_REGEX);
    if (!firstMatch) {
      // Not a single-char mark — pass through unchanged
      result.push(rawLines[i]);
      i++;
      continue;
    }

    // Start of a potential run of single-char marks. Collect them all.
    const indent = firstMatch[1]; // Preserve indentation of the first mark
    const chars: string[] = [];
    chars.push(firstMatch[2] ?? firstMatch[3] ?? ''); // Quoted (group 2) or unquoted (group 3)

    let j = i + 1;
    while (j < rawLines.length) {
      const nextMatch = rawLines[j].match(SINGLE_CHAR_MARK_REGEX);
      if (!nextMatch) break;
      chars.push(nextMatch[2] ?? nextMatch[3] ?? '');
      j++;
    }

    // Only collapse if the run has 3+ marks (otherwise not worth it)
    if (j - i >= 3) {
      // Empty marks (no content) represent whitespace between words — replace with spaces.
      // e.g. ['z','a','u','t','h','','i','s'] → "zauth is"
      const collapsed = chars
        .map((c) => c || ' ')
        .join('')
        .trim();
      if (collapsed.length > 0) {
        result.push(`${indent}- text: "${collapsed}"`);
      }
      // else: all empty marks — just drop them
    } else {
      // Short run (1-2 marks) — keep original lines
      for (let k = i; k < j; k++) {
        result.push(rawLines[k]);
      }
    }
    i = j;
  }

  return result;
};

// ============================================
// Roles for interactive-only snapshot filtering
// ============================================
// These role sets control what appears in the "interactiveOnly" output —
// a lighter snapshot sent on revisited URLs to save ~60-70% tokens.

// Status/feedback ARIA roles that carry critical signals like "Transaction Submitted",
// "Error: Invalid Input", "Loading...", etc. Non-interactive but essential for the
// agent to see — stripping them would make the agent think nothing happened after a click.
const STATUS_ROLES = new Set(['alert', 'status', 'meter', 'progressbar', 'tooltip']);

// Structural ARIA roles kept as one-level parents of interactive/status elements.
// Provides hierarchy context (e.g., "navigation > link") without all the static content.
const STRUCTURAL_ROLES = new Set(['navigation', 'region', 'form', 'main']);

// ============================================
// Simple string hash — deterministic, fast, no crypto dependency
// ============================================
// Produces a short hex string from input text. Used to detect when the
// set of interactive elements changes between steps (SPA tab switch,
// modal opened, filter applied, etc.).
function simpleHash(input: string): string {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    // Standard djb2-style hash: shift left 5 + add char code
    const char = input.charCodeAt(i);
    hash = ((hash << 5) - hash + char) | 0; // | 0 forces 32-bit integer
  }
  // Convert to hex, handle negative values with >>> 0 (unsigned shift)
  return (hash >>> 0).toString(16).padStart(8, '0');
}

// ============================================
// collapseRepetitiveGroups — Collapse runs of identical interactive elements
// ============================================
// Detects when the same interactive element (same role:name) appears many times
// in a row — e.g., 50 chat message upvote buttons "+" — and collapses the middle
// to a single summary line. This serves two purposes:
//   1. Saves tokens (~2,000 per snapshot on chat-heavy pages)
//   2. Prevents the repetitive section from pushing important UI elements past
//      the character truncation boundary (the game board after the chat feed)
//
// A "block" is one interactive line plus any non-interactive context lines
// preceding it (avatar, username, message text, etc.). Consecutive blocks with
// the same role:name form a "run." Runs with 8+ blocks get collapsed — we keep
// the first 3 and last 2 blocks intact so the LLM can see the pattern, and
// replace the middle with: [... N more: button "+" ...]
//
// Refs in collapsed blocks are still in the refs Map and compactJSON — tools can
// still resolve them. The LLM just won't see them in the YAML.
function collapseRepetitiveGroups(inputLines: string[]): string[] {
  const REF_REGEX = /\[ref=@e\d+\]/;
  const ROLE_NAME_REGEX = /- (\w+) "([^"]*)"/;
  const COLLAPSE_THRESHOLD = 8; // Minimum run size to trigger collapsing
  const KEEP_HEAD = 3; // Blocks to keep at the start of a collapsed run
  const KEEP_TAIL = 2; // Blocks to keep at the end of a collapsed run

  // --- Phase 1: Split lines into "blocks" ---
  // Each block = one interactive line + any non-interactive lines before it.
  // Non-interactive lines (img, text, paragraph) are context for the interactive
  // element that follows them (e.g., avatar + username + message → upvote button).
  interface Block {
    startIdx: number; // First line of the block (could be a context line)
    endIdx: number; // Last line — the interactive line itself
    roleName: string; // "button:+" for grouping
  }

  const blocks: Block[] = [];
  let blockStart = 0; // Where the next block's context begins

  for (let i = 0; i < inputLines.length; i++) {
    if (REF_REGEX.test(inputLines[i])) {
      // This is an interactive line — close the current block
      const match = inputLines[i].match(ROLE_NAME_REGEX);
      const roleName = match ? `${match[1]}:${match[2]}` : '';
      blocks.push({ startIdx: blockStart, endIdx: i, roleName });
      blockStart = i + 1; // Next block starts after this line
    }
  }
  // Any lines after the last interactive element are trailing context (not a block)

  if (blocks.length === 0) return inputLines;

  // --- Phase 2: Find consecutive runs of the same roleName ---
  // A "run" is a sequence of blocks where every block has the same role:name.
  // When the role:name changes, the run ends and a new one starts.
  interface Run {
    roleName: string;
    blockIndices: number[]; // Indices into the blocks[] array
  }

  const runs: Run[] = [];
  let currentRun: Run | null = null;

  for (let bi = 0; bi < blocks.length; bi++) {
    if (currentRun && currentRun.roleName === blocks[bi].roleName) {
      currentRun.blockIndices.push(bi);
    } else {
      if (currentRun) runs.push(currentRun);
      currentRun = { roleName: blocks[bi].roleName, blockIndices: [bi] };
    }
  }
  if (currentRun) runs.push(currentRun);

  // --- Phase 3: Build collapse ranges for runs that exceed the threshold ---
  // For each long run, mark the line range to collapse (middle blocks) and
  // generate a human-readable summary line.
  interface CollapseRange {
    startLine: number; // First line to collapse (inclusive)
    endLine: number; // Last line to collapse (inclusive)
    summary: string; // Replacement summary line
  }

  const collapseRanges: CollapseRange[] = [];

  for (const run of runs) {
    if (run.blockIndices.length < COLLAPSE_THRESHOLD) continue;

    // Middle blocks = everything except the first KEEP_HEAD and last KEEP_TAIL
    const collapsedCount = run.blockIndices.length - KEEP_HEAD - KEEP_TAIL;
    if (collapsedCount <= 0) continue;

    const firstCollapseBlock = blocks[run.blockIndices[KEEP_HEAD]];
    const lastCollapseBlock = blocks[run.blockIndices[run.blockIndices.length - KEEP_TAIL - 1]];

    // Extract role and name for the summary line
    const colonIdx = run.roleName.indexOf(':');
    const role = colonIdx >= 0 ? run.roleName.slice(0, colonIdx) : run.roleName;
    const name = colonIdx >= 0 ? run.roleName.slice(colonIdx + 1) : '';

    // Match the indentation of the first collapsed line for clean YAML formatting
    const indent = inputLines[firstCollapseBlock.startIdx].match(/^(\s*)/)?.[1] || '  ';
    const summary = `${indent}[... ${collapsedCount} more: ${role} "${name}" ...]`;

    collapseRanges.push({
      startLine: firstCollapseBlock.startIdx,
      endLine: lastCollapseBlock.endIdx,
      summary,
    });
  }

  // No collapsible runs found — return lines unchanged
  if (collapseRanges.length === 0) return inputLines;

  // --- Phase 4: Build output with collapsed ranges replaced ---
  const result: string[] = [];
  let skipUntil = -1;

  for (let i = 0; i < inputLines.length; i++) {
    // Skip lines inside a collapsed range
    if (i <= skipUntil) continue;

    // Check if this line starts a collapsed range
    const range = collapseRanges.find((r) => i === r.startLine);
    if (range) {
      result.push(range.summary);
      skipUntil = range.endLine; // Skip all lines up to (and including) the range end
    } else {
      result.push(inputLines[i]);
    }
  }

  return result;
}

// ============================================
// extractDOM — Main export, called by investigator.ts, orchestrator.ts
// ============================================
// Returns a SnapshotResult with:
//   - full: annotated YAML string with [ref=@eN] markers on interactive elements
//   - compactJSON: array of {ref, role, name} objects for lean context
//   - refs: Map<string, RefEntry> for resolving refs in tool calls
//   - hash: hex string for detecting SPA content changes
//
// The full snapshot looks like:
//   Page: Uniswap Interface
//   URL: https://app.uniswap.org/swap
//
//   - navigation "Main":
//     - link "Swap" [ref=@e1]
//     - link "Pool" [ref=@e2]
//   - heading "Swap" [level=1]
//   - button "Connect Wallet" [ref=@e3]
//   - textbox "Search tokens" [ref=@e4]
//
// Non-interactive elements (headings, paragraphs, images) keep their original
// format — only interactive roles get ref annotations.
export async function extractDOM(page: Page): Promise<SnapshotResult> {
  // --- 1. Get page title and URL (not included in ariaSnapshot) ---
  const title = await page.title();
  const url = page.url();

  // --- 2. Capture the aria snapshot ---
  // Modal-aware: if a dialog/modal is open, snapshot only that subtree.
  // This avoids the "300 Play buttons behind the modal" problem — the LLM
  // only sees the 5-10 interactive elements inside the modal.
  // Falls back to full body snapshot if no modal is detected.
  let rawSnapshot: string;
  let scopedToModal = false;
  try {
    // Check for open modal/dialog — try multiple common patterns
    const modalLocator = page.locator('[role="dialog"], [aria-modal="true"], dialog[open]').first();
    const modalVisible = await modalLocator.isVisible({ timeout: 300 }).catch(() => false);

    if (modalVisible) {
      rawSnapshot = await modalLocator.ariaSnapshot({ timeout: 5000 });
      scopedToModal = true;
    } else {
      rawSnapshot = await page.locator('body').ariaSnapshot({ timeout: 5000 });
    }
  } catch {
    // Fallback: if ariaSnapshot fails, return empty result.
    // This can happen on pages that crash, have no body, or block access.
    // Return empty result with both full and interactiveOnly set to the same fallback text
    const fallbackText = `Page: ${title}\nURL: ${url}\n\n[aria snapshot unavailable]`;
    return {
      full: fallbackText,
      interactiveOnly: fallbackText,
      compactJSON: [],
      refs: new Map(),
      hash: '00000000',
    };
  }

  // --- 2b. Collapse single-character mark bloat (Fix #16) ---
  // Sites with typewriter animations wrap each character in a <mark> tag.
  // Playwright's ariaSnapshot emits one YAML line per <mark>, turning a single
  // sentence into ~250 lines. Collapse them into `- text: "..."` lines.
  // See collapseMarkLines() JSDoc for full rules.
  const rawLines = rawSnapshot.split('\n');
  const markCollapsedLines = collapseMarkLines(rawLines);

  // --- 3. Scan lines and annotate interactive elements with refs ---
  // Playwright's ariaSnapshot YAML has consistent line patterns like:
  //   - button "Connect Wallet"
  //   - link "Docs"
  //   - textbox "Search tokens"
  //   - heading "Swap" [level=1]
  //
  // We use a regex to extract the role and name from each line.
  // For interactive roles, we assign a ref ID and track nth for disambiguation.

  // Regex to find role "name" patterns in aria YAML lines.
  // Captures: (role) and (name) from patterns like:  - button "Connect Wallet"
  // The role is an unquoted word, the name is in double quotes.
  // This also matches nested lines like:  - list "Nav": \n  - link "Home"
  const roleNameRegex = /- (\w+) "([^"]*)"/;

  // Counter for ref IDs — increments for each interactive element found
  let refCounter = 0;

  // Track how many times each role:name combo appears for nth disambiguation.
  // e.g., if there are 14 "Copy URL" buttons, they get nth=0, nth=1, ..., nth=13.
  const roleNameCounts = new Map<string, number>();

  // The ref lookup map — used by click/typeText to resolve @eN to a locator
  const refs = new Map<string, RefEntry>();

  // Compact JSON array — lightweight element list for lean context steps
  const compactJSON: { ref: string; role: string; name: string }[] = [];

  // Process each line of the mark-collapsed YAML snapshot
  const lines = markCollapsedLines;
  const annotatedLines: string[] = [];

  for (const line of lines) {
    const match = line.match(roleNameRegex);

    if (match) {
      const role = match[1]; // e.g., "button", "link", "heading"
      const name = match[2]; // e.g., "Connect Wallet", "Docs"

      // Only annotate interactive roles with refs
      if (INTERACTIVE_ROLES.has(role)) {
        // Track nth for duplicate role+name disambiguation
        const key = `${role}:${name}`;
        const nth = roleNameCounts.get(key) || 0;
        roleNameCounts.set(key, nth + 1);

        // Assign ref ID
        const ref = `@e${refCounter}`;
        refCounter++;

        // Store in the lookup map for tool resolution
        refs.set(ref, { role, name, nth });

        // Add to compact JSON for lean context
        compactJSON.push({ ref, role, name });

        // Annotate the YAML line: append [ref=@eN] before any trailing content
        // e.g., '  - button "Swap"' → '  - button "Swap" [ref=@e1]'
        annotatedLines.push(`${line} [ref=${ref}]`);
        continue;
      }
    }

    // Non-interactive or non-matching line — keep as-is
    annotatedLines.push(line);
  }

  // --- 3b. Collapse repetitive groups (e.g., 50 chat upvote buttons) ---
  // Must run BEFORE truncation so the important UI elements after the chat
  // aren't pushed past the 4500-char limit. Uses original annotatedLines for
  // the full snapshot; interactiveOnlyLines gets its own collapsing below.
  const collapsedAnnotatedLines = collapseRepetitiveGroups(annotatedLines);

  // --- 4. Build the full annotated snapshot ---
  let fullSnapshot = collapsedAnnotatedLines.join('\n');

  // Truncate if too long (same logic as before, preserving line boundaries)
  if (fullSnapshot.length > MAX_ARIA_SNAPSHOT_CHARS) {
    const truncated = fullSnapshot.slice(0, MAX_ARIA_SNAPSHOT_CHARS);
    const lastNewline = truncated.lastIndexOf('\n');
    fullSnapshot =
      (lastNewline > 0 ? truncated.slice(0, lastNewline) : truncated) +
      '\n[... truncated — page has more elements below]';
  }

  // Prepend page title and URL header
  const modalNote = scopedToModal ? '\n[Scoped to open dialog — page content behind modal is hidden]' : '';
  const full = `Page: ${title}\nURL: ${url}${modalNote}\n\n${fullSnapshot}`;

  // --- 4b. Build interactive-only snapshot ---
  // A filtered version of the annotated YAML that keeps only:
  //   1. Interactive roles (buttons, links, textboxes, etc.) — already have [ref=@eN] markers
  //   2. Status/feedback roles (alert, status, meter, progressbar, tooltip) — carry signals
  //   3. Structural parents (navigation, region, form, main) — one level of hierarchy context
  //
  // Everything else (headings, paragraphs, images, lists, listitems) is stripped.
  // This saves ~60-70% of tokens compared to the full snapshot. Sent on revisited URLs
  // where the agent already saw the full layout and just needs updated interactive elements.
  //
  // Two-pass approach:
  //   Pass 1: Identify which lines to include (interactive/status + their structural parents)
  //   Pass 2: Build filtered output from the annotated lines (which have [ref=@eN] markers)

  // Set of line indices to include in the interactive-only output
  const includeLines = new Set<number>();

  // Pass 1: Find interactive/status lines and their nearest structural parent
  for (let idx = 0; idx < lines.length; idx++) {
    const lineMatch = lines[idx].match(roleNameRegex);
    if (!lineMatch) continue;

    const lineRole = lineMatch[1];

    // Include lines with interactive roles (button, link, textbox, etc.)
    // and status/feedback roles (alert, status, meter, progressbar, tooltip)
    if (INTERACTIVE_ROLES.has(lineRole) || STATUS_ROLES.has(lineRole)) {
      includeLines.add(idx);

      // Walk backwards through lines to find the nearest structural parent.
      // "Nearest parent" = the first line with LESS indentation that has a structural role.
      // This gives one level of hierarchy context (e.g., "navigation > link").
      const myIndent = lines[idx].search(/\S/); // Position of first non-whitespace char
      for (let j = idx - 1; j >= 0; j--) {
        const parentIndent = lines[j].search(/\S/);
        // A line with less indentation is a parent in the YAML tree
        if (parentIndent < myIndent) {
          const parentMatch = lines[j].match(roleNameRegex);
          if (parentMatch && STRUCTURAL_ROLES.has(parentMatch[1])) {
            includeLines.add(j); // Include the structural parent
          }
          break; // Only one parent level — stop walking
        }
      }
    }
  }

  // Pass 2: Build the filtered output using annotated lines (which have [ref=@eN] markers)
  const interactiveOnlyLines: string[] = [];
  for (let idx = 0; idx < annotatedLines.length; idx++) {
    if (includeLines.has(idx)) {
      interactiveOnlyLines.push(annotatedLines[idx]);
    }
  }

  // Collapse repetitive groups in the interactive-only output too.
  // In this output, context lines are already stripped, so each "block" is just
  // a single interactive line — the algorithm still groups consecutive same-name
  // elements and collapses the middle (e.g., 50 button "+" → 3 + summary + 2).
  const collapsedInteractiveOnlyLines = collapseRepetitiveGroups(interactiveOnlyLines);
  let interactiveOnlySnapshot = collapsedInteractiveOnlyLines.join('\n');

  // Apply same truncation as the full snapshot (same MAX_ARIA_SNAPSHOT_CHARS limit)
  if (interactiveOnlySnapshot.length > MAX_ARIA_SNAPSHOT_CHARS) {
    const truncated = interactiveOnlySnapshot.slice(0, MAX_ARIA_SNAPSHOT_CHARS);
    const lastNewline = truncated.lastIndexOf('\n');
    interactiveOnlySnapshot =
      (lastNewline > 0 ? truncated.slice(0, lastNewline) : truncated) +
      '\n[... truncated — page has more elements below]';
  }

  // Prepend page title and URL header (same format as full snapshot)
  const interactiveOnly = `Page: ${title}\nURL: ${url}${modalNote}\n\n${interactiveOnlySnapshot}`;

  // --- 5. Compute content hash for SPA change detection ---
  // Hash the compact JSON string — if interactive elements change (even on
  // the same URL), the hash will differ and trigger a fresh full snapshot.
  const hashInput = JSON.stringify(compactJSON);
  const hash = simpleHash(hashInput);

  return { full, interactiveOnly, compactJSON, refs, hash };
}
