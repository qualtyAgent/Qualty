import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { fetchScan } from "../../shared/api";
import { DASHBOARD_BASE_URL } from "../../shared/config";
import type { ScanResult, TokenScanResponse } from "../../shared/types";
import { InProgressCard } from "./InProgressCard";
import { NotVerifiedCard } from "./NotVerifiedCard";
import { ScanCard } from "./ScanCard";

interface QualtyBadgeProps {
  address: string;
  /** URL to the extension-bundled logo (chrome.runtime.getURL). */
  iconUrl: string;
  /** Shadow-DOM container (under document.body) that the hover card is portaled into. */
  cardContainer: HTMLElement;
}

type LoadState =
  | { kind: "loading" }
  | { kind: "data"; data: TokenScanResponse }
  | { kind: "not-scanned" }
  | { kind: "error"; message: string };

const initialState: LoadState = { kind: "loading" };

const CARD_WIDTH = 360;
const GAP = 8;

const LOADING_CARD_CLASSES =
  "rounded-xl border border-white/10 bg-[color:var(--color-surface-1)] p-5 text-sm text-white/70";
const ERROR_CARD_CLASSES =
  "rounded-xl border border-red-500/30 bg-[color:var(--color-surface-1)] p-5 text-sm text-white/80";

const toLoadState = (result: ScanResult): LoadState => {
  if (!result.ok) return { kind: "error", message: result.error };
  if ("notScanned" in result) return { kind: "not-scanned" };
  return { kind: "data", data: result.data };
};

/**
 * The pill users see inline on the DEX token header, plus a hover card that's
 * portaled to a separate Shadow DOM host attached to `document.body`. Portaling
 * the card outside the DEX's DOM tree means no ancestor's `transform` /
 * `filter` / `will-change` can trap `position: fixed` beneath their panels —
 * the card always sits above the page.
 */
export const QualtyBadge: React.FC<QualtyBadgeProps> = ({ address, iconUrl, cardContainer }) => {
  const [state, setState] = useState<LoadState>(initialState);
  const [open, setOpen] = useState(false);
  const [cardPos, setCardPos] = useState<{ top: number; left: number } | null>(null);
  const pillRef = useRef<HTMLAnchorElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);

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

  const clearHideTimer = (): void => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  };

  const computeCardPos = (): void => {
    const pill = pillRef.current;
    if (!pill) return;
    const rect = pill.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const desiredLeft = rect.left + rect.width / 2 - CARD_WIDTH / 2;
    const left = Math.max(8, Math.min(desiredLeft, viewportWidth - CARD_WIDTH - 8));
    const top = rect.bottom + GAP;
    setCardPos({ top, left });
  };

  const onEnter = (): void => {
    clearHideTimer();
    computeCardPos();
    setOpen(true);
  };
  const onLeave = (): void => {
    clearHideTimer();
    hideTimerRef.current = window.setTimeout(() => setOpen(false), 150);
  };

  const dashboardHref = useMemo(() => `${DASHBOARD_BASE_URL}/${encodeURIComponent(address)}`, [address]);

  const cardStyle =
    cardPos === null
      ? undefined
      : ({
          position: "fixed",
          top: `${cardPos.top}px`,
          left: `${cardPos.left}px`,
          width: `${CARD_WIDTH}px`,
        } as const);

  const cardBody = (
    <>
      {state.kind === "loading" && <div className={LOADING_CARD_CLASSES}>Loading Qualty scan…</div>}
      {state.kind === "data" &&
        (state.data.fullScanResult.status === "not_verified" ? (
          <NotVerifiedCard address={state.data.address} symbol={state.data.symbol} />
        ) : state.data.fullScanResult.status === "pending" ? (
          <InProgressCard address={state.data.address} symbol={state.data.symbol} />
        ) : (
          <ScanCard data={state.data} />
        ))}
      {state.kind === "not-scanned" && <NotVerifiedCard address={address} />}
      {state.kind === "error" && <div className={ERROR_CARD_CLASSES}>Couldn't reach Qualty: {state.message}</div>}
    </>
  );

  return (
    <>
      <a
        ref={pillRef}
        href={dashboardHref}
        target="_blank"
        rel="noreferrer noopener"
        aria-label="Open Qualty verification"
        onMouseEnter={onEnter}
        onMouseLeave={onLeave}
        onFocus={onEnter}
        onBlur={onLeave}
        className="inline-flex shrink-0 items-center justify-center align-middle transition-transform hover:scale-110"
      >
        <img src={iconUrl} alt="Qualty" className="h-[15px] w-[15px]" />
      </a>

      {open &&
        createPortal(
          <div style={cardStyle} onMouseEnter={onEnter} onMouseLeave={onLeave}>
            {cardBody}
          </div>,
          cardContainer,
        )}
    </>
  );
};
