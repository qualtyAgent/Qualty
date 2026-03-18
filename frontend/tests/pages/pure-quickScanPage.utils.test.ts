import type { SprintResult } from "@/api/types/sprinter";
import type { VerificationPhase } from "@/features/verification/types";
import {
  buildQuickScanActivityUpdates,
  buildQuickScanAlerts,
  deriveQuickScanCompletion,
  deriveQuickScanFormState,
  deriveSseHitLock,
} from "@/pages/quickScanPage.utils";

import { mockSprintResult } from "../mocks/factories";

// ====================================================================
// deriveSseHitLock
// ====================================================================
describe("deriveSseHitLock", () => {
  test("false when phase != completed", () => {
    expect(deriveSseHitLock("extracting", mockSprintResult({ error: "locked", checks: [] }))).toBe(false);
  });

  test("false when sprintResult is null", () => {
    expect(deriveSseHitLock("completed", null)).toBe(false);
  });

  test("false when sprintResult has no error", () => {
    expect(deriveSseHitLock("completed", mockSprintResult())).toBe(false);
  });

  test("false when sprintResult has checks (even with error)", () => {
    expect(
      deriveSseHitLock(
        "completed",
        mockSprintResult({ error: "partial", checks: [{ type: "ca", status: "match", summary: "ok" }] }),
      ),
    ).toBe(false);
  });

  test("true when phase=completed + error + empty checks", () => {
    expect(deriveSseHitLock("completed", mockSprintResult({ error: "locked", checks: [] }))).toBe(true);
  });
});

// ====================================================================
// deriveQuickScanCompletion
// ====================================================================
describe("deriveQuickScanCompletion", () => {
  const defaults = {
    effectiveResult: mockSprintResult() as SprintResult | null,
    sseHitLock: false,
    isRemotelyScanning: false,
    sprintPhase: "completed" as VerificationPhase,
  };
  const call = (overrides: Partial<typeof defaults> = {}) => deriveQuickScanCompletion({ ...defaults, ...overrides });

  test("false when no effectiveResult", () => {
    expect(call({ effectiveResult: null, sprintPhase: "idle" })).toBe(false);
  });

  test("false when sseHitLock", () => {
    expect(call({ sseHitLock: true })).toBe(false);
  });

  test("false when isRemotelyScanning", () => {
    expect(call({ isRemotelyScanning: true })).toBe(false);
  });

  test("false when phase=extracting", () => {
    expect(call({ sprintPhase: "extracting" })).toBe(false);
  });

  test("true when result + no lock + not remote + phase=completed", () => {
    expect(call()).toBe(true);
  });

  test("true when result + no lock + not remote + phase=idle", () => {
    expect(call({ sprintPhase: "idle" })).toBe(true);
  });
});

// ====================================================================
// deriveQuickScanFormState
// ====================================================================
describe("deriveQuickScanFormState", () => {
  test("idle → Scan Token, enabled", () => {
    expect(deriveQuickScanFormState(false, false, false)).toEqual({
      isScanning: false,

      formButtonLabel: "Scan Token",
    });
  });

  test("extracting → Scanning..., disabled", () => {
    expect(deriveQuickScanFormState(true, false, false)).toEqual({
      isScanning: true,

      formButtonLabel: "Scanning...",
    });
  });

  test("remotely scanning → Scanning..., disabled", () => {
    expect(deriveQuickScanFormState(false, true, false)).toEqual({
      isScanning: true,

      formButtonLabel: "Scanning...",
    });
  });

  test("completed → Already Scanned, enabled", () => {
    expect(deriveQuickScanFormState(false, false, true)).toEqual({
      isScanning: false,

      formButtonLabel: "Already Scanned",
    });
  });
});

// ====================================================================
// buildQuickScanAlerts
// ====================================================================
describe("buildQuickScanAlerts", () => {
  test("empty when idle (nothing active, no error)", () => {
    expect(buildQuickScanAlerts(false, false, null)).toEqual([]);
  });

  test("purple Crawling web when extracting (SSE description)", () => {
    const alerts = buildQuickScanAlerts(true, false, null);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].variant).toBe("purple");
    expect(alerts[0].title).toBe("Crawling web");
    expect(alerts[0].description).toContain("Fetching token metadata");
  });

  test("purple Crawling web when remotely scanning (remote description)", () => {
    const alerts = buildQuickScanAlerts(false, true, null);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].description).toContain("already running");
  });

  test("error alert when sprintError set", () => {
    const alerts = buildQuickScanAlerts(false, false, "Token not found");
    expect(alerts).toHaveLength(1);
    expect(alerts[0].variant).toBe("error");
    expect(alerts[0].description).toBe("Token not found");
  });

  test("both purple + error when extracting AND error", () => {
    const alerts = buildQuickScanAlerts(true, false, "Network timeout");
    expect(alerts).toHaveLength(2);
    expect(alerts[0].variant).toBe("purple");
    expect(alerts[1].variant).toBe("error");
  });
});

// ====================================================================
// buildQuickScanActivityUpdates
// ====================================================================
describe("buildQuickScanActivityUpdates", () => {
  const defaults = {
    sprintLogs: [] as string[],
    isRemotelyScanning: false,
    isCompleted: false,
    sprintError: null as string | null,
  };
  const call = (overrides: Partial<typeof defaults> = {}) =>
    buildQuickScanActivityUpdates({ ...defaults, ...overrides });

  test("empty when idle", () => {
    expect(call()).toEqual([]);
  });

  test("deduplicates consecutive identical lines", () => {
    expect(call({ sprintLogs: ["Fetching", "Fetching", "Scanning"] })).toEqual(["Fetching", "Scanning"]);
  });

  test("does NOT deduplicate non-consecutive duplicates", () => {
    expect(call({ sprintLogs: ["A", "B", "A"] })).toEqual(["A", "B", "A"]);
  });

  test("trims whitespace, skips empty lines", () => {
    expect(call({ sprintLogs: ["  hello  ", "", "   ", "world"] })).toEqual(["hello", "world"]);
  });

  test("appends 'Scan in progress' when remote + no logs", () => {
    expect(call({ isRemotelyScanning: true })).toContain("Scan in progress");
  });

  test("does NOT append 'Scan in progress' when remote + has logs", () => {
    expect(call({ isRemotelyScanning: true, sprintLogs: ["Fetching"] })).not.toContain("Scan in progress");
  });

  test("appends 'Scan complete' when completed", () => {
    expect(call({ isCompleted: true })).toContain("Scan complete");
  });

  test("appends 'Scan failed' when error", () => {
    expect(call({ sprintError: "Failed" })).toContain("Scan failed");
  });
});
