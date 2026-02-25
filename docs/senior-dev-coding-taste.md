# Senior Dev Coding Taste (from `feat/queue`)

Derived from diff: `frontend-pages` pre-merge commit `94c0307` vs `feat/queue` head `99bae1b`.

## What This Style Optimizes For

- Clear lifecycle modeling over "single big async flow".
- Predictable state transitions with explicit terminal/transient states.
- Strong type contracts shared between backend and frontend.
- Operational readiness (queueing, retries, observability, deployment wiring).
- Readability through structure and comments, not cleverness.

## Coding Preferences To Follow

### 1) Name by behavior, not by generic action

- Prefer precise names like `useExtractAndEnqueue` over broad names like `useVerify`.
- Encode lifecycle in names and types (`extracting`, `queued`, `completed`).
- Use domain terms in type names (`QueueJobSummary`, `VerificationStatusResponse`).

### 2) Model lifecycle as explicit states

- Represent flows as state machines in types and conditionals.
- Separate transient states from terminal states.
- Poll only while state is transient; stop polling when terminal.

### 3) Keep stages separated and composable

- Stage orchestration should be explicit and documented.
- Split responsibilities across focused services/hooks: pipeline orchestration, queue enqueue/process, status polling, UI rendering by state.
- Avoid mixing stage execution with persistence concerns in one large method.

### 4) Cache-first, then enqueue/work

- Check cache first and exit early when possible.
- Make force behavior explicit and scoped (e.g., force stage 3 re-run, not all stages).
- Deduplicate queued work by domain key (token address).

### 5) Build central shared contracts

- Keep API clients centralized (`api/client.ts`), not ad hoc per endpoint.
- Keep query keys centralized (`api/queryKeys.ts`) to avoid invalidation drift.
- Keep queue/status payloads strongly typed on both backend and frontend.

### 6) Prioritize operational robustness

- Queue defaults include retries/backoff and retention.
- Add infra dependencies alongside feature code (Valkey, compose wiring, env keys).
- Include runtime status endpoints for frontends (`/queue`, `/queue/jobs/:id`, `/status`).

### 7) Use heavy explanatory comments for intent

- This style intentionally adds dense JSDoc and inline "why" comments.
- Explain stage purpose, edge cases, and API response semantics.
- Group long files into sections with visible separators.

### 8) Prefer guard clauses and explicit branches

- Fail fast on missing data (`if (!token) return ...`).
- Handle edge cases explicitly (missing `jobId`, empty claims, no website).
- Avoid deeply nested logic when guards can flatten flow.

### 9) Keep tests scenario-driven and explicit

- Write tests per stage/path ("fresh", "claims_cached", "full_cache", "force").
- Build mock/factory helpers with defaults and explicit overrides.
- Assert side effects, not only return values (enqueue called, cache key deleted, etc.).

## Team Rules We Should Mirror In New Code

- Add/extend types before wiring UI state.
- Introduce lifecycle/status enums before implementing async orchestration.
- Add polling stop conditions and cache invalidation rules explicitly.
- Add queue/job observability and failure logging from day one.
- Add tests for each lifecycle branch and early exit.

## Style Shortcuts (quick checklist before commit)

- Are names precise to behavior?
- Is lifecycle modeled as explicit states?
- Are cache checks and early exits explicit?
- Are contracts typed end-to-end?
- Are comments explaining "why", not just "what"?
- Are transient-state polls bounded and stop correctly?
- Are key success/failure branches tested?
