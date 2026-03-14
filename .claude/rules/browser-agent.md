---
globs: "backend/src/services/browser-agent/**"
---

# Browser Agent

The browser agent verifies claims about Solana tokens by browsing websites with Playwright and using Claude for decision-making. Full documentation is in `docs/browser-agent-mechanics.md` and `docs/browser-agent-flow.md`.

## Architecture

Pipeline: **Preflight → Strategist → Investigator → Judge**.

- **Preflight** — deterministic (not an AI agent). Classifies claims into lanes, selects adapters.
- **Strategist** — Claude Sonnet. Plans the investigation approach based on preflight data.
- **Investigator** — Claude Sonnet. Browses the website using 23 tools to gather evidence. Has a budget of tool calls governed by `costGovernor.ts`.
- **Judge** — Claude Sonnet at temperature 0. Reviews evidence and issues a verdict. No browsing tools — judges only on evidence collected by the Investigator.

The Opus escalation (`callOpusInputUnlock`) is narrowly scoped to resolving input-gated UI flows, not a general-purpose fallback.

## Key Concepts

- **6 lanes:** api, ui, realtime, wallet-connect, wallet-transact, external-platform
- **6 verdicts:** verified, broken, larp, untestable, site_not_functioning, inconclusive
- **Evidence gates** (`evidenceGate.ts`) — activation state requirements that must be met before the Judge can issue a verdict. Lane-specific (e.g. api requires HTTP attempt, ui requires execution attempt).
- **Claim classifier** (`claimClassifier.ts`) — assigns lanes based on claim content keywords.
- **Cost governor** (`costGovernor.ts`) — enforces tool call budgets per claim.
- **Tools** — 23 tools registered in `tools/registry.ts`. Each tool is a separate file in `tools/`.
