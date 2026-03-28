---
globs: "frontend/**"
---

# Frontend Conventions

React + Vite + Tailwind CSS v4 + TanStack Router (file-based routing) + TanStack Query (mutations + queries) + Zustand (global state for verification lifecycle). Prettier (printWidth: 120) + ESLint with React plugins + browser globals. Frontend uses `prettier-plugin-tailwindcss` for class sorting and `prettier-plugin-classnames` for class wrapping.

## Component Patterns

- Components use `React.FC<Props>` arrow function pattern with named exports.
- **Keep components small and focused.** One component per file. If a component is getting long, consider whether it's doing too much and could be split into sub-components. Pure functions, shared constants, and hooks that are used across multiple components belong in separate files (e.g. `*.utils.ts`). Constants that are only used by one component (CSS class strings, config arrays for rendering) can stay in that component's file — they're implementation details, not shared code.
- Tailwind CSS v4 — uses `@import "tailwindcss"` + `@theme` block in `index.css` (not tailwind.config.js). Vite plugin: `@tailwindcss/vite`.
- Brand color: `#9c48e2` (purple), available as `bg-brand`, `text-brand`, etc.
- Surface colors: `surface-0` through `surface-3` for dark theme layering.
- SiteTopNav mobile breakpoint is `md:` (768px) — desktop nav items, Dashboard CTA, and mobile hamburger toggle all switch at `md:`.
- Base `Input` component uses `focus-visible:ring-0` — consumers control focus borders via `focus-visible:border-*` classes (e.g. `focus-visible:border-brand`).
- Frontend forms use **TanStack Form** (`@tanstack/react-form`) with Zod validation via `@tanstack/zod-form-adapter`. Zod schemas live in feature folders (e.g. `features/waitlist/validation.ts`). Form field components and helpers live alongside their forms (e.g. `features/waitlist/components/form-field.tsx`, `form-utils.ts`).

## Routing

TanStack Router with file-based route generation. Routes live in `routes/`, auto-generated tree in `routeTree.gen.ts`. The Vite plugin (`@tanstack/router-plugin/vite`) regenerates the route tree on file changes.

- `routes/__root.tsx` — Root route, renders `RootLayout`
- `routes/index.tsx` — Landing page (renders `LandingPage`)
- `routes/dashboard/index.tsx` — Dashboard home page
- `routes/dashboard/$address.tsx` — Full scan verification details (supports `?force=true`)
- `routes/dashboard/quick-scan/$address.tsx` — Qualty Sprinter quick scan (supports `?force=true`)
- `routes/docs.tsx` — Documentation page
- `routes/waitlist.tsx` — Waitlist page (renders `WaitlistPage`)

## Data Fetching

- Use TanStack Query `useMutation` for actions that trigger server work (scans, verifications). Use `useQuery` for passive data loading.
- SSE streaming works inside mutations via the `onLog` callback pattern — the mutation function calls `sseRequest()` which streams logs, and React state accumulates them.

## State Management

- `features/verification/store.ts` — Zustand global store for verification lifecycle state. Both the full-scan lifecycle hook and QuickScanPage sync their computed state here via `sync()`; components read individual fields via selectors (`useVerificationStore(s => s.field)`) to avoid unnecessary re-renders.
- `hooks/useVerificationLifecycle.ts` — Orchestrates full-scan verification lifecycle. Returns `void` — components read from the store.
- `hooks/useSprinterLifecycle.ts` — Independent sprinter lifecycle hook for quick scan.

## Frontend Structure

- **Pages:** `pages/LandingPage.tsx`, `DashboardPage.tsx`, `VerificationDetailsPage.tsx`, `QuickScanPage.tsx`, `DocsPage.tsx`, `WaitlistPage.tsx`
- **Features:** `features/verification/`, `features/queue/`, `features/dashboard/`, `features/landing/`, `features/waitlist/`, `features/docs/`
- **Shared components:** `components/ui/` (shadcn/ui), `components/navigation/` (SiteTopNav, SiteFooter), `components/CopyableAddress.tsx`, `components/TokenImage.tsx`, `components/StatusBadge.tsx`, `components/SectionPanel.tsx`
- **API layer:** `api/sse.ts`, `api/endpoints/`, `api/types/`. Barrel export from `api/index.ts`.
- **Constants:** `constants/api.ts` — `VITE_API_BASE_URL` (default: `http://localhost:3000/api/v1`), `VITE_GOOGLE_SHEETS_WEBHOOK_URL`

## Frontend Testing

Vitest with three-layer test architecture. Tests live in `frontend/tests/`. Config uses Vitest `projects` in `vite.config.ts` to run two environments from one `vitest run`.

**Layer 1 — Pure functions (node environment):** Files matching `pure-*.test.ts` run in Node with no DOM. Tests extracted utility functions (`quickScanPage.utils.ts`, `verificationDetailsPage.utils.ts`, `tokenAddressForm.utils.ts`) that contain derived-state logic (alerts, activity updates, form state machines).

**Layer 2 — Hooks (browser mode):** Hook tests use `renderHook` from `vitest-browser-react` running in real Chromium via Playwright. Mock the API layer with `vi.mock("@/api")`. Use `vi.waitFor()` for async assertions. Wrap hooks in `createQueryWrapper()` from `tests/helpers/render.tsx`.

**Layer 3 — Components (browser mode):** Component tests use `render` from `vitest-browser-react` + `userEvent`/`page` from `vitest/browser`. Real browser events via Chrome DevTools Protocol.

**Test patterns:**
- Promise constructor parameters must be named `resolve`/`reject` (or `_resolve`/`_reject`) — the `promise/param-names` ESLint rule rejects shorthand like `r`, `rej`, `res`.
- Mock factories in `tests/mocks/factories.ts` — always use `mockToken()`, `mockSprintResult()`, etc. Never inline raw objects. Factories compose (e.g. `mockSprintResult` calls `mockToken` internally).
- Zustand store tests use the vanilla API (`useStore.getState()`) — no React rendering needed. Reset in `beforeEach` via `resetVerificationStore()` from `tests/helpers/render.tsx`.
- Pure alert functions return `PureStatusAlert` with `iconType?: "spinner" | "clock"` instead of JSX. Pages map to React elements via `mapAlertIcon()`.
- Browser mode runs headless Chromium. Dependencies that cause Vite re-optimization must be added to `optimizeDeps.include` in the browser project config.
