---
globs: "frontend/**"
---

# Frontend Conventions

React + Vite + Tailwind CSS v4 + TanStack Router (file-based routing) + TanStack Query (mutations + queries) + Zustand (global state for verification lifecycle). Prettier (printWidth: 120) + ESLint with React plugins + browser globals. Frontend uses `prettier-plugin-tailwindcss` for class sorting and `prettier-plugin-classnames` for class wrapping.

## Component Patterns

- Components use `React.FC<Props>` arrow function pattern with named exports.
- Tailwind CSS v4 — uses `@import "tailwindcss"` + `@theme` block in `index.css` (not tailwind.config.js). Vite plugin: `@tailwindcss/vite`.
- Brand color: `#9c48e2` (purple), available as `bg-brand`, `text-brand`, etc.
- Surface colors: `surface-0` through `surface-3` for dark theme layering.
- SiteTopNav mobile breakpoint is `md:` (768px) — desktop nav items, Dashboard CTA, and mobile hamburger toggle all switch at `md:`.
- Base `Input` component uses `focus-visible:ring-0` — consumers control focus borders via `focus-visible:border-*` classes (e.g. `focus-visible:border-brand`).
- Frontend form validation uses Zod schemas directly (no react-hook-form). Schemas live in feature folders (e.g. `features/waitlist/validation.ts`). The generic `validateField()` helper in `utils/validation.ts` validates individual field values against any Zod schema.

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

Vitest (same `describe`/`test`/`expect` API as Jest). Tests live in `frontend/tests/` with pattern `**/*.test.ts`. Config is in the `test` block of `vite.config.ts` with `globals: true`.

- Zustand store tests use the vanilla API (`useStore.getState()`) — no React rendering or DOM needed. Reset the store in `beforeEach` to prevent state leaking between tests.
