---
name: review-dirty
description: Review uncommitted code changes using a second LLM (Codex) for an independent assessment
---

# Review Dirty

Send uncommitted code changes to Codex for an independent review. A second LLM with different cognitive patterns catches issues the primary agent might miss.

## Steps

1. Check if there are any uncommitted changes (staged, unstaged, or untracked):
   ```bash
   git status --short
   ```

2. If there are no changes at all, tell the user there's nothing to review and stop.

3. Shell out to Codex to review the changes. Use `codex exec` in non-interactive mode — Codex runs in the repo and can use `git diff`, `git status`, and read files itself:
   ```bash
   codex exec "Review all uncommitted changes in this repo (staged, unstaged, and untracked files). Use git diff HEAD and git ls-files --others --exclude-standard to find them. Look for bugs, logic errors, missed edge cases, security issues, and style problems. Be specific — reference file names and line numbers. If everything looks good, say so."
   ```
   Use a generous timeout (5+ minutes) — Codex may take a while on large diffs.

4. Present the Codex review output to the user verbatim — do not editorialize or summarize.

## Important

- This is a **read-only** skill. Do not modify any files — only review and report.
- If Codex is not installed or the command fails, tell the user to install it: `npm install -g @openai/codex`
- The value is in getting a second opinion from a different model — don't filter or second-guess its output.
