import type React from "react";
import type { CSSProperties } from "react";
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
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "data"; data: TokenScanResponse }
  | { kind: "not-scanned" }
  | { kind: "error"; message: string };

const initialState: LoadState = { kind: "idle" };

const CARD_WIDTH = 360;
const GAP = 8;

// Mirrors MUI's `Grow` transition (padre uses this across its own popovers):
// opacity 200 ms + transform 133 ms, both on the "standard" easing. scaleY is
// deliberately scaleX² so the card expands with a subtle perspective rather
// than a uniform scale — that's MUI's implementation detail, replicated here.
const ANIM_EASE = "cubic-bezier(0.4, 0, 0.2, 1)";
const OPACITY_DURATION_MS = 200;
const TRANSFORM_DURATION_MS = 133;
const EXIT_UNMOUNT_DELAY_MS = OPACITY_DURATION_MS + 20; // buffer to ensure exit finishes
const SCALE_INITIAL = "scale(0.75, 0.5625)";
const SCALE_RESTING = "scale(1, 1)";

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
 *
 * Enter/exit animation: we track `mounted` (in DOM) and `visible` (animating
 * to its resting state) separately. Opening sets `mounted=true`, then flips
 * `visible=true` on the next frame so the CSS transition runs from the
 * initial (opacity:0, translateY(-4px)) class state. Closing flips `visible`
 * off and waits `ANIM_DURATION_MS` before unmounting so the exit transition
 * completes.
 */
export const QualtyBadge: React.FC<QualtyBadgeProps> = ({ address, iconUrl, cardContainer }) => {
  const [state, setState] = useState<LoadState>(initialState);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);
  const [cardPos, setCardPos] = useState<{ top: number; left: number } | null>(null);
  const pillRef = useRef<HTMLAnchorElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const inFlightRef = useRef(false);
  // Tracks the latest address rendered by the component. An in-flight fetch
  // captures its target address at call time and compares against this ref on
  // completion — if they diverge (user navigated to a different token mid-fetch),
  // the stale response is discarded instead of overwriting the new address's state.
  const currentAddressRef = useRef(address);

  // On address change, reset state and the in-flight flag so the new address
  // can fetch immediately. Stale responses from the previous address are
  // discarded inside `refresh()` via the target-vs-current comparison.
  useEffect(() => {
    currentAddressRef.current = address;
    setState(initialState);
    inFlightRef.current = false;
  }, [address]);

  const refresh = async (): Promise<void> => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    const targetAddress = address;
    // Only show the loading card on the very first fetch for this address.
    // On subsequent hovers we keep the previous card visible while the new
    // fetch flies in — prevents a jarring "Loading..." flicker on re-hover.
    setState((prev) => (prev.kind === "idle" ? { kind: "loading" } : prev));
    try {
      const result = await fetchScan(targetAddress, { force: true });
      if (currentAddressRef.current !== targetAddress) return;
      setState(toLoadState(result));
    } catch (err: unknown) {
      if (currentAddressRef.current !== targetAddress) return;
      const message = err instanceof Error ? err.message : String(err);
      setState({ kind: "error", message });
    } finally {
      if (currentAddressRef.current === targetAddress) inFlightRef.current = false;
    }
  };

  useEffect(() => {
    if (open) {
      setMounted(true);
      const raf = requestAnimationFrame(() => setVisible(true));
      return () => cancelAnimationFrame(raf);
    }
    setVisible(false);
    const timer = window.setTimeout(() => setMounted(false), EXIT_UNMOUNT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [open]);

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
    // Every hover kicks off a force-refresh so status changes (e.g. a scan
    // the user just triggered on qualty.io moving from `not_verified` to
    // `pending` / `completed`) are visible without reloading the DEX page.
    void refresh();
  };
  const onLeave = (): void => {
    clearHideTimer();
    hideTimerRef.current = window.setTimeout(() => setOpen(false), 150);
  };

  const dashboardHref = useMemo(() => `${DASHBOARD_BASE_URL}/${encodeURIComponent(address)}`, [address]);

  const cardStyle: CSSProperties | undefined =
    cardPos === null
      ? undefined
      : {
          position: "fixed",
          top: `${cardPos.top}px`,
          left: `${cardPos.left}px`,
          width: `${CARD_WIDTH}px`,
          // MUI-Grow-matched entrance/exit: opacity 200 ms, transform 133 ms,
          // both on standard easing. Origin is top-center because the card
          // is anchored under the pill and grows downward.
          transformOrigin: "center top",
          transition: [
            `opacity ${OPACITY_DURATION_MS}ms ${ANIM_EASE}`,
            `transform ${TRANSFORM_DURATION_MS}ms ${ANIM_EASE}`,
          ].join(", "),
          transform: visible ? SCALE_RESTING : SCALE_INITIAL,
          opacity: visible ? 1 : 0,
          willChange: "transform, opacity",
        };

  const cardBody = (
    <>
      {(state.kind === "idle" || state.kind === "loading") && (
        <div className={LOADING_CARD_CLASSES}>Loading Qualty scan…</div>
      )}
      {state.kind === "data" &&
        (state.data.fullScanResult.status === "not_verified" ? (
          <NotVerifiedCard address={state.data.address} symbol={state.data.symbol} />
        ) : state.data.fullScanResult.status === "pending" || state.data.fullScanResult.status === "extracting" ? (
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

      {mounted &&
        createPortal(
          <div style={cardStyle} onMouseEnter={onEnter} onMouseLeave={onLeave}>
            {cardBody}
          </div>,
          cardContainer,
        )}
    </>
  );
};
