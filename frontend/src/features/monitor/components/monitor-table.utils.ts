import { useEffect, useState } from "react";

import type { FilterChipStatus, MonitorFilterState } from "../filter";
import type { MonitoredTokenStatus, MonitorFeedToken } from "../types";

// ── Types ───────────────────────────────────────────────────────────

export type SortField = "detected" | "mcap";
export type SortDirection = "asc" | "desc";

// ── Constants ───────────────────────────────────────────────────────

/** Statuses where clicking navigates to the dashboard (verification data exists). */
export const CLICKABLE_STATUSES: Set<MonitoredTokenStatus> = new Set<MonitoredTokenStatus>([
  "in_queue",
  "verifying",
  "verification_complete",
]);

export const externalLinkClass =
  "text-xs text-white/60 transition-colors hover:text-brand hover:underline underline-offset-2";

// ── Helpers ─────────────────────────────────────────────────────────

export const formatTime = (iso: string, now: number): string => {
  const diffMs = now - new Date(iso).getTime();
  const diffSec = Math.max(0, Math.round(diffMs / 1000));

  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
};

// ── Hooks ───────────────────────────────────────────────────────────

export const useNow = (): number => {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    // Respect prefers-reduced-motion — slower tick reduces visual churn
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const interval = prefersReducedMotion ? 10_000 : 1_000;
    const id = setInterval(() => setNow(Date.now()), interval);
    return () => clearInterval(id);
  }, []);

  return now;
};

// ── Filtering + sorting ─────────────────────────────────────────────

export const filterTokens = (
  tokens: MonitorFeedToken[],
  search: string,
  filterState: MonitorFilterState,
): MonitorFeedToken[] => {
  let filtered = tokens;

  if (search) {
    const q = search.toLowerCase();
    filtered = filtered.filter(
      (t) =>
        t.symbol.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.address.toLowerCase().includes(q) ||
        t.websiteUrl?.toLowerCase().includes(q) ||
        t.twitterHandle?.toLowerCase().includes(q),
    );
  }

  if (filterState.active.size > 0) {
    filtered = filtered.filter((t) => {
      if (filterState.active.has(t.status as FilterChipStatus)) return true;
      if (t.status === "trigger_failed" && filterState.active.has("failed")) return true;
      if (t.status === "no_claims" && filterState.active.has("verification_complete") && filterState.includeNoClaims) {
        return true;
      }

      return false;
    });
  }

  return filtered;
};

export const sortTokens = (
  tokens: MonitorFeedToken[],
  field: SortField,
  direction: SortDirection,
): MonitorFeedToken[] => {
  const sorted = [...tokens];
  const dir = direction === "asc" ? 1 : -1;

  sorted.sort((a, b) => {
    if (field === "detected") {
      return (new Date(a.detectedAt).getTime() - new Date(b.detectedAt).getTime()) * dir;
    }
    if (field === "mcap") {
      return ((a.marketCapUsd ?? 0) - (b.marketCapUsd ?? 0)) * dir;
    }
    return 0;
  });

  return sorted;
};
