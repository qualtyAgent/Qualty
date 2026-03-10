import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef } from "react";

import { queryKeys } from "../api/queryKeys";
import type { SprintStatusResponse } from "../api/types/sprinter";
import { SectionPanel } from "../components/SectionPanel";
import { DashboardActivityPanel } from "../features/dashboard/components/DashboardActivityPanel";
import { DashboardSurface } from "../features/dashboard/components/DashboardSurface";
import { ScanModeToggle } from "../features/verification/components/ScanModeToggle";
import { SprintResultsPanel } from "../features/verification/components/SprintResultsPanel";
import type { StatusAlert } from "../features/verification/components/StatusAlerts";
import { StatusAlerts } from "../features/verification/components/StatusAlerts";
import { TokenAddressForm } from "../features/verification/components/TokenAddressForm";
import { TokenCard } from "../features/verification/components/TokenCard";
import { useSprinterLifecycle } from "../features/verification/hooks/useSprinterLifecycle";
import { useSprintResult } from "../features/verification/hooks/useSprintResult";

/**
 * Quick Scan page — focused sprinter-only flow.
 *
 * Mounted at `/dashboard/quick-scan/:address`. Runs the sprinter scan
 * (token metadata + website crawl + CA/social checks) and displays
 * traffic-light verdicts. No queue, no browser verification.
 *
 * Backend caches sprint results — repeat visits return cached data
 * instantly. Pass `?force=true` to bypass the cache.
 */
export const QuickScanPage: React.FC = () => {
  const { address } = useParams({ from: "/dashboard/quick-scan/$address" });
  const { force: forceFromUrl } = useSearch({ from: "/dashboard/quick-scan/$address" });
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Consume the force flag exactly once on first render
  const forceConsumed = useRef<boolean | null>(null);
  if (forceConsumed.current === null) {
    forceConsumed.current = forceFromUrl === true;
  }

  // Tracks the address we've already triggered a sprint for. Using the address
  // instead of a boolean prevents React Strict Mode from double-firing the
  // sprint (Strict Mode re-runs effects, but the ref value persists).
  const triggeredAddress = useRef<string | null>(null);

  // Sprint lifecycle — independent of the full verification pipeline
  const {
    runSprint,
    reset: resetSprinter,
    phase: sprintPhase,
    result: sprintResult,
    error: sprintError,
    logs: sprintLogs,
  } = useSprinterLifecycle();

  // Clear ?force=true from the URL so a refresh won't re-trigger
  useEffect(() => {
    if (forceConsumed.current) {
      void navigate({
        to: "/dashboard/quick-scan/$address",
        params: { address },
        search: { force: false },
        replace: true,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
  }, []);

  // Route/address change: reset sprint state.
  // Skips on first mount (nothing to reset) and Strict Mode remounts (same address).
  useEffect(() => {
    if (triggeredAddress.current === null) return;
    if (triggeredAddress.current === address) return;

    forceConsumed.current = forceFromUrl === true;
    resetSprinter();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- no forceFromUrl
  }, [address, resetSprinter]);

  // Track whether the backend reported an in-progress crawl. Once seen,
  // keep polling until the result arrives. Declared before the hook so
  // the ref is available for the polling condition.
  const wasRemoteInProgress = useRef(false);

  // Poll for sprint status via TanStack Query.
  // The query cache survives navigation — if the user switches to full-scan
  // and back, the cached result displays instantly (no SSE re-trigger).
  // Polling is enabled when:
  // 1. The SSE hit a Valkey lock ("scan already in progress") — wait for crawl to finish
  // 2. The GET endpoint reports in_progress — another tab/user started a crawl
  const sseHitLock = sprintPhase === "completed" && sprintResult?.error !== undefined && !sprintResult.checks.length;
  const { data: cachedResult, isInProgress: isRemoteInProgress } = useSprintResult(
    address,
    sseHitLock || wasRemoteInProgress.current,
  );

  // Update the ref after the hook call — keep polling until a result arrives
  wasRemoteInProgress.current = isRemoteInProgress && !cachedResult;

  // Auto-trigger sprint on mount (or when address changes).
  // Skips if the query cache already has results or if a remote crawl is running.
  // Keyed by address so Strict Mode re-runs see the same address and bail out.
  useEffect(() => {
    if (triggeredAddress.current === address) return;
    triggeredAddress.current = address;

    // Query cache already has results — no need to re-trigger SSE
    if (cachedResult && !forceConsumed.current) {
      forceConsumed.current = false;
      return;
    }

    // Backend reports a crawl is already running — just poll for the result
    if (isRemoteInProgress && !forceConsumed.current) {
      forceConsumed.current = false;
      return;
    }

    const force = forceConsumed.current ?? false;
    forceConsumed.current = false;
    runSprint(address, force);
  }, [address, runSprint, cachedResult, isRemoteInProgress]);

  // Seed the query cache when the SSE mutation completes. This way, if the user
  // navigates away and back, the cached result displays instantly without refetching.
  useEffect(() => {
    if (sprintPhase !== "completed" || !sprintResult || sprintResult.error) return;

    const statusResponse: SprintStatusResponse = { status: "completed", result: sprintResult };
    queryClient.setQueryData(queryKeys.sprintResult(address), statusResponse);
  }, [sprintPhase, sprintResult, address, queryClient]);

  // --- Derived state ---
  // Use the hook's result when available (active scan), fall back to query cache
  const effectiveResult = sprintResult ?? cachedResult ?? null;
  const isExtracting = sprintPhase === "extracting";
  // Backend reports a crawl is running (e.g. user navigated away and back, or another tab started it)
  const isRemotelyScanning = isRemoteInProgress && !cachedResult;
  const isCompleted =
    effectiveResult !== null &&
    !sseHitLock &&
    !isRemotelyScanning &&
    (sprintPhase === "completed" || sprintPhase === "idle");

  // Form button state — disabled while scanning (locally or remotely).
  const isScanning = isExtracting || isRemotelyScanning;
  const formDisabled = isScanning;
  const formButtonLabel = isScanning ? "Scanning..." : isCompleted ? "Already Scanned" : "Scan Token";

  /** Navigate to a (possibly different) token's quick-scan page, or re-scan the current one. */
  const handleVerify = useCallback(
    (nextAddress: string, nextForce: boolean): void => {
      const trimmed = nextAddress.trim();
      if (!trimmed) return;

      if (trimmed === address) {
        // Same address → re-run in-place. Remove stale query cache so
        // effectiveResult doesn't fall back to old data during the scan.
        queryClient.removeQueries({ queryKey: queryKeys.sprintResult(address) });
        resetSprinter();
        triggeredAddress.current = address;
        runSprint(trimmed, nextForce);
        return;
      }

      // Different address → navigate
      void navigate({
        to: "/dashboard/quick-scan/$address",
        params: { address: trimmed },
        search: { force: nextForce },
      });
    },
    [address, queryClient, resetSprinter, runSprint, navigate],
  );

  // --- Mode toggle: navigate to the full-scan route ---
  const handleModeChange = useCallback(() => {
    void navigate({
      to: "/dashboard/$address",
      params: { address },
      search: { force: false },
    });
  }, [navigate, address]);

  // --- Build alerts from sprint state ---
  const alerts = useMemo<StatusAlert[]>(() => {
    const result: StatusAlert[] = [];

    if (isExtracting || isRemotelyScanning) {
      result.push({
        variant: "purple",
        icon: <Loader2 className="animate-spin text-purple-300" />,
        title: "Crawling web",
        description: isRemotelyScanning
          ? "A scan is already running for this token. Results will appear automatically."
          : "Fetching token metadata and scanning the website for contract address and social links.",
      });
    }

    if (sprintError) {
      result.push({
        variant: "error",
        title: "Verification failed",
        description: sprintError,
      });
    }

    return result;
  }, [isExtracting, isRemotelyScanning, sprintError]);

  // --- Build activity log updates for DashboardActivityPanel ---
  const activityUpdates = useMemo(() => {
    const updates: string[] = [];

    // SSE logs from the sprinter — deduplicate consecutive identical lines
    for (const line of sprintLogs) {
      const trimmed = line.trim();
      if (trimmed && updates[updates.length - 1] !== trimmed) updates.push(trimmed);
    }

    // Remote in-progress: no SSE logs, just a status message
    if (isRemotelyScanning && updates.length === 0) {
      updates.push("Scan in progress");
    }

    if (isCompleted) updates.push("Scan complete");
    if (sprintError) updates.push("Scan failed");

    return updates;
  }, [sprintLogs, isRemotelyScanning, isCompleted, sprintError]);

  // --- Conditional panels ---

  const tokenResult = effectiveResult?.tokenResult;
  const domainCheckResult = effectiveResult?.domainCheckResult ?? null;
  const showSprintResults = isCompleted && effectiveResult !== null;

  const topLeftPanel = tokenResult ? (
    <TokenCard token={tokenResult} domainCheck={domainCheckResult} className="h-full" />
  ) : (
    <SectionPanel title="Token Overview" className="h-full">
      <div className="bg-surface-1 rounded-md border border-white/12 p-3">
        <p className="text-xs text-white/65">Token metadata will appear shortly.</p>
      </div>
    </SectionPanel>
  );

  const topRightPanel = showSprintResults ? (
    <SprintResultsPanel sprint={effectiveResult} className="h-full" />
  ) : isScanning ? (
    <SectionPanel title="Qualty Sprinter" dotColor="purple" hasDivider className="h-full">
      <div className="bg-surface-1 rounded-md border border-white/12 p-3">
        <p className="text-xs text-white/65">Scanning website...</p>
      </div>
    </SectionPanel>
  ) : (
    <SectionPanel title="Qualty Sprinter" dotColor="purple" hasDivider className="h-full">
      <div className="bg-surface-1 rounded-md border border-white/12 p-3">
        <p className="text-xs text-white/65">Enter a token address to scan.</p>
      </div>
    </SectionPanel>
  );

  return (
    <section className="flex min-h-screen flex-col">
      <DashboardSurface
        inputPanel={
          <div className="space-y-3">
            <ScanModeToggle currentMode="sprinter" onModeChange={handleModeChange} />
            <TokenAddressForm
              key={address}
              initialAddress={address}
              onSubmit={handleVerify}
              disabled={formDisabled}
              completed={isCompleted}
              buttonLabel={formButtonLabel}
              actionLabel="Scan Token"
              forceLabel="Force Rescan"
            />
          </div>
        }
        mainPanel={
          <div className="space-y-4 font-mono">
            <StatusAlerts alerts={alerts} />

            <div className="grid gap-4">
              <div className="grid gap-4 lg:grid-cols-[minmax(0,0.34fr)_minmax(0,0.66fr)] lg:items-stretch lg:gap-5">
                <div className="h-full min-w-0">{topLeftPanel}</div>
                <div className="h-full min-w-0">{topRightPanel}</div>
              </div>

              <DashboardActivityPanel updates={activityUpdates} isLive={isScanning} className="min-w-0" />
            </div>
          </div>
        }
      />
    </section>
  );
};
