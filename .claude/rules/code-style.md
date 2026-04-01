---
globs: "**/*.{ts,tsx}"
---

# Code Style

**The project owner is learning to code.** When explaining things in conversation (plans, PR descriptions, discussions), be beginner-friendly — explain what patterns do, how APIs work, and why decisions were made.

**Code comments should be proportional** — don't write 5 lines of comments for 1 line of code. A brief inline comment on a non-obvious line is good. A paragraph explaining a simple function call is too much. Use JSDoc (`/** */`) before exported functions, components, constants, interfaces, and their fields — JSDoc shows up in IDE hover tooltips and autocomplete, so use it instead of `//` for anything that's exported.

**JSDoc quality rules:**
- Every JSDoc must add value beyond the name. Don't restate the name in different words (e.g. `/** Fetches data. */` on `fetchData` is useless).
- For utility functions where the name alone isn't enough, add `@example` tags showing real usage.
- Don't add JSDoc to self-explanatory things like `createdAt`/`updatedAt` timestamp fields.

**Use arrow functions for standalone/outside functions** (`const foo = () => {}`), not `function` declarations. Class methods should use regular method syntax (`methodName() {}`), not arrow function properties.

**Form submit handlers use `SubmitEvent<HTMLFormElement>`** (imported from `react` as `type SubmitEvent`), NOT `FormEvent<HTMLFormElement>`.

**Use Tailwind predefined text sizes** — prefer `text-xs`, `text-sm`, `text-base`, etc. instead of arbitrary values like `text-[10px]` or `text-[11px]`.

**Comments explain current state, not history** — no "moved from X", "see Y for where this used to live", "this was extracted from Z". Just describe what the code does now. No historical narrative in comments.

## Naming and Structure

- **Variable names mirror class names** — a variable holding a `SomeService` instance should be named `someService`, a `TradeWatcherRuntime` should be `tradeWatcher` or `tradeWatcherRuntime`. Match the class name in camelCase unless there's a clear reason not to (e.g. multiple instances of the same type). Exception: `ValkeyService` is named `valkey` (infrastructure shorthand, used everywhere).
- **Name by behavior, not by generic action** — prefer precise names like `useExtractAndEnqueue` over broad names like `useVerify`. Encode lifecycle in names and types (`extracting`, `queued`, `completed`). Use domain terms in type names (`QueueJobSummary`, `VerificationStatusResponse`).
- **Prefer guard clauses over deep nesting** — fail fast on missing data (`if (!token) return ...`). Handle edge cases explicitly. Avoid deeply nested logic when guards can flatten the flow. Use judgement — don't convert every `if/else` into a guard. Guards are best for preconditions and early exits, not for control flow where both branches have equal weight.

## Dependencies and Packages

**Always search for the latest version** when adding new dependencies, updating Dockerfiles, or recommending packages. Never guess versions from memory — training data has a cutoff and may be outdated. Check npm, Docker Hub, or official docs for current versions and whether a package is still actively maintained.

## Lint Rules

**Never add `eslint-disable` comments to fix lint errors.** Always fix the underlying code issue instead. The only exception is when the user explicitly asks for a disable comment. When a pre-commit hook fails due to lint errors, fix the actual code and re-commit — don't suppress warnings.

**Always use `lint:fix`** — never run `lint` alone. The user always wants auto-fix applied.
