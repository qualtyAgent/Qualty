import type React from "react";
import { useEffect, useMemo, useState } from "react";

import { fetchScan } from "../../shared/api";
import { DASHBOARD_BASE_URL } from "../../shared/config";
import type { ScanResult, TokenScanResponse } from "../../shared/types";
import { ScanCard } from "./ScanCard";

interface QualtyBadgeProps {
  address: string;
  /** URL to the extension-bundled logo (chrome.runtime.getURL). */
  iconUrl: string;
}

type LoadState =
  | { kind: "loading" }
  | { kind: "data"; data: TokenScanResponse }
  | { kind: "not-scanned" }
  | { kind: "error"; message: string };

const initialState: LoadState = { kind: "loading" };

const toLoadState = (result: ScanResult): LoadState => {
  if (!result.ok) return { kind: "error", message: result.error };
  if ("notScanned" in result) return { kind: "not-scanned" };
  return { kind: "data", data: result.data };
};

/**
 * The pill icon users see inline on the DEX page + the hover card.
 *
 * Hover card state machine:
 *   - mouseenter or focus → show card
 *   - mouseleave / blur, with a 150ms delay → hide card
 * The delay lets users drag the cursor from the pill into the card without
 * losing the hover.
 */
export const QualtyBadge: React.FC<QualtyBadgeProps> = ({ address, iconUrl }) => {
  const [state, setState] = useState<LoadState>(initialState);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setState(initialState);
    fetchScan(address)
      .then((result) => {
        if (!cancelled) setState(toLoadState(result));
        return result;
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : String(err);
        setState({ kind: "error", message });
      });
    return () => {
      cancelled = true;
    };
  }, [address]);

  const onEnter = (): void => setOpen(true);
  const onLeave = (): void => {
    // 150ms grace period so the user can cross the visual gap between pill and card.
    setTimeout(() => setOpen(false), 150);
  };

  const dashboardHref = useMemo(() => `${DASHBOARD_BASE_URL}/${encodeURIComponent(address)}`, [address]);

  return (
    <div className="relative inline-flex" onMouseEnter={onEnter} onMouseLeave={onLeave}>
      <a
        href={dashboardHref}
        target="_blank"
        rel="noreferrer noopener"
        aria-label="Open Qualty verification"
        className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[color:var(--color-brand-muted)]
          ring-1 ring-[color:var(--color-brand)]/40 transition-transform hover:scale-105"
      >
        <img src={iconUrl} alt="Qualty" className="h-4 w-4" />
      </a>

      {open && (
        <div className="absolute top-full left-1/2 z-[2147483647] mt-2 -translate-x-1/2">
          {state.kind === "loading" && (
            <div
              className="w-[360px] rounded-xl border border-white/10 bg-[color:var(--color-surface-1)] p-5 text-sm
                text-white/70"
            >
              Loading Qualty scan…
            </div>
          )}
          {state.kind === "data" && <ScanCard data={state.data} />}
          {state.kind === "not-scanned" && (
            <div
              className="w-[360px] rounded-xl border border-white/10 bg-[color:var(--color-surface-1)] p-5 text-white"
            >
              <p className="text-[11px] font-semibold tracking-[0.16em] text-[color:var(--color-brand)] uppercase">
                Qualty verification
              </p>
              <p className="mt-3 text-sm text-white/80">This token hasn't been scanned yet.</p>
              <a
                href={dashboardHref}
                target="_blank"
                rel="noreferrer noopener"
                className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-[color:var(--color-brand)]
                  hover:underline"
              >
                Scan on Qualty &gt;
              </a>
            </div>
          )}
          {state.kind === "error" && (
            <div
              className="w-[360px] rounded-xl border border-red-500/30 bg-[color:var(--color-surface-1)] p-5 text-sm
                text-white/80"
            >
              Couldn't reach Qualty: {state.message}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
