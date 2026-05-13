---
name: review-pr
description: Deep review of a pull request — produce a numbered findings report (bugs, logic errors, missed edge cases, security, style), then walk through each item one at a time with the user. Specific file:line references throughout.
---

# Review PR

Two phases, in order:

1. Comprehensive initial review → a numbered findings report.
2. One-by-one walkthrough with the user, one item at a time.

Everything else (filing issues, committing) is secondary and only happens when the user signals to.

## Phase 1: Initial review

1. Get the PR. If invoked with a number argument, use it. Otherwise auto-detect:
   ```bash
   gh pr view --json number -q .number
   ```

2. Fetch metadata + full diff:
   ```bash
   gh pr view <N> --json title,baseRefName,headRefName,files,additions,deletions
   gh pr diff <N>
   ```

3. Read the full diff. For non-trivial PRs, also read surrounding code in the changed files so you understand call sites and invariants.

4. Check out the branch locally so tests can run:
   ```bash
   git fetch origin pull/<N>/head:pr-<N>-review
   git checkout pr-<N>-review
   ```

5. Produce the report. Look for **bugs, logic errors, missed edge cases, security issues, and style problems**. Group by category:
   - **Bugs / logic issues**
   - **Smaller issues** (style, structure, minor correctness)
   - **Test issues** (coverage gaps, name/assertion mismatches, missing edge cases)
   - **Security** (call out explicitly even if nothing concerning)

   For each finding:
   - Number it sequentially.
   - Severity emoji: 🟠 needs-attention, 🟡 medium, 🟢 minor.
   - Reference exact `file:line`.
   - Explain *why* it's a problem, not just *what*.
   - State whether it's a real bug or a style/policy concern.

   End with a short "Suggested priority" pointing at the highest-impact items.

6. **Stop.** Do not start applying changes. Ask the user which item to begin with.

## Phase 2: One-by-one walkthrough

For each item the user picks:

1. **Re-explain in depth.** Show the relevant code, trace the failure mode, name the invariants. Go deeper than the initial summary.

2. **Revise honestly.** If on closer look the issue is smaller (or larger) than initially flagged, say so. Don't defend a finding you no longer believe in.

3. **Propose options** (usually 2-3) with honest trade-offs. Recommend one. Wait for the user's pick.

4. **Apply the chosen fix.** Edit the relevant files. Immediately run targeted tests + lint.

5. **Report concisely.** "X/Y tests pass. ✅ #N complete. Continue with #(N+1)?"

Be willing to downgrade or drop items as you go — a 🟡 may turn out to be 🟢 or a non-issue on closer inspection.

## When follow-up work surfaces

If something comes up that doesn't fit the PR (pre-existing bug, larger refactor, infra work, items the user defers), don't file an issue immediately. **Surface it inline, draft the body, and ask before filing.**

- Mention in line ("Worth flagging for a separate issue: …") or batch into a "📌 For your awareness" section near the end.
- Show the draft title and key acceptance criteria so the user can edit scope.
- Ask: "Want me to file this as an issue?" Only run `gh issue create` after explicit yes.

Issue body should let a future agent pick it up cold: context, file:line references, acceptance criteria checkboxes, suggested approach with code snippets, pre-work / caveats, out of scope, test commands, originating PR reference. Use HEREDOC + `cat <<'EOF' ... EOF` to preserve formatting.

Exception: if the user says "file an issue about X", treat that as pre-approval and go straight to filing.

## When verification is in scope

Be proactive about creative ways to verify the change beyond unit tests — but always inform and ask before adding temporary code, and always be explicit about what manual testing the user still needs to do.

Creative verification to propose:
- Hit running endpoints with `curl` (liveness, readiness, metrics) and check the response shape and gauge values.
- Add a temporary dev-only endpoint to exercise paths that mocks can't reach — async-close behavior, real library quirks, lifecycle interactions. Production-guard it (`NODE_ENV !== 'production'` check), test, then revert.
- Block the network briefly to simulate dropped connections.
- Tighten thresholds via env vars so slow paths run fast in dev.
- Force-stale state via a test-only method to trigger reconnect / cleanup logic.
- Run the dev server and observe real traffic for a few minutes.

For **any** temporary code injection (dev endpoints, force-state methods, fixtures):
1. Describe what you'd add and what it would prove or rule out.
2. Note that you'll revert it after.
3. Get explicit approval before editing.
4. After testing, revert and confirm the working tree is clean.

After verification, **tell the user explicitly what's still on them to verify manually**. List specific steps with exact commands, not "manually test this" — for example: "restart the dev server, hit `/foo` with `X-Internal-Key` from Doppler, watch the logs for `Y`, click `Z` in the browser and confirm `W`."

## When the user wants to ship

Don't auto-commit or auto-push. Each step needs its own approval.

1. Show the diff (`git diff` or `git diff --cached`).
2. Ask: "Ready to commit?" → commit.
3. Ask separately: "Push to origin?" → push.
4. If a new PR is needed, ask before running `gh pr create`.

If the review polish is substantial, present the choice in step 1: push directly to the PR's head branch, or open a stacked PR targeting it.

For commits: HEREDOC, `Closes #N` for any follow-up issues being closed, `Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>`.

Exception: if the user says "commit and push" (combined instruction), treat that as combined pre-approval.

## Important

- Run targeted tests after every code change, never the full suite (`.claude/rules/backend-testing.md` if present).
- Match existing project conventions (`.claude/rules/`, `CLAUDE.md`).
- Use ASCII typography in new comments / docs unless the codebase explicitly uses unicode characters.
- Default to small, focused fixes per item. Don't bundle multiple item fixes in one edit.
