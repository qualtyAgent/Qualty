import { useVerificationStore } from "../../src/features/verification/store";
import type { VerificationState } from "../../src/features/verification/store";

// ====================================================================
// Zustand verification store tests.
//
// The store is a global singleton, so each test resets it in beforeEach
// to prevent state leaking between tests. We access state via
// `useVerificationStore.getState()` (Zustand's vanilla API — no React
// rendering needed).
// ====================================================================

/** Shorthand — grab the current store snapshot without React. */
const getState = (): VerificationState => useVerificationStore.getState();

beforeEach(() => {
  // Reset to initial defaults before every test so no state leaks between tests
  getState().reset();
});

// ====================================================================
// Initial state — all fields should have safe defaults so the page
// renders a clean empty state before the lifecycle hook syncs data.
// ====================================================================

describe("initial state", () => {
  test("data fields default to undefined or null", () => {
    const state = getState();

    expect(state.tokenResult).toBeUndefined();
    expect(state.domainCheckResult).toBeNull();
    expect(state.twitterResult).toBeNull();
    expect(state.verificationResult).toBeNull();
  });

  test("lifecycle fields default to idle / empty", () => {
    const state = getState();

    expect(state.statusLoading).toBe(false);
    expect(state.statusData).toBeUndefined();
    expect(state.phase).toBe("idle");
    expect(state.extractionLoading).toBe(false);
    expect(state.sseError).toBeNull();
    expect(state.logs).toEqual([]);
    expect(state.jobId).toBeNull();
    expect(state.jobData).toBeUndefined();
  });

  test("display flags default to false with idle phases", () => {
    const state = getState();

    expect(state.isProcessing).toBe(false);
    expect(state.isExtracting).toBe(false);
    expect(state.isQueued).toBe(false);
    expect(state.isCompleted).toBe(false);
    expect(state.showRemoteProcessingNotice).toBe(false);
    expect(state.formPhase).toBe("idle");
  });

  test("handleVerify is a no-op function", () => {
    const { handleVerify } = getState();

    // Should be a function that does nothing (doesn't throw)
    expect(typeof handleVerify).toBe("function");
    expect(() => handleVerify("someAddress", true)).not.toThrow();
  });
});

// ====================================================================
// sync() — batch-updates a subset of fields. Used by the lifecycle
// hook inside useLayoutEffect to push all computed state at once.
// ====================================================================

describe("sync()", () => {
  test("updates only the fields provided, leaves others at defaults", () => {
    getState().sync({ phase: "extracting", extractionLoading: true });

    const state = getState();
    // Updated fields
    expect(state.phase).toBe("extracting");
    expect(state.extractionLoading).toBe(true);
    // Untouched fields stay at defaults
    expect(state.tokenResult).toBeUndefined();
    expect(state.isCompleted).toBe(false);
    expect(state.logs).toEqual([]);
  });

  test("multiple syncs merge — second call preserves first call's values", () => {
    getState().sync({ phase: "extracting", logs: ["Fetching metadata"] });
    getState().sync({ isQueued: true, jobId: "job-123" });

    const state = getState();
    // First sync's values still present
    expect(state.phase).toBe("extracting");
    expect(state.logs).toEqual(["Fetching metadata"]);
    // Second sync's values merged in
    expect(state.isQueued).toBe(true);
    expect(state.jobId).toBe("job-123");
  });

  test("can overwrite a field set by a previous sync", () => {
    getState().sync({ phase: "extracting" });
    getState().sync({ phase: "queued" });

    expect(getState().phase).toBe("queued");
  });

  test("can sync handleVerify with a real function", () => {
    const calls: Array<{ address: string; force: boolean }> = [];
    const mockVerify = (address: string, force: boolean) => {
      calls.push({ address, force });
    };

    getState().sync({ handleVerify: mockVerify });
    getState().handleVerify("abc123", true);

    expect(calls).toEqual([{ address: "abc123", force: true }]);
  });

  test("can sync complex data objects", () => {
    const token = { address: "So1ana", name: "Test", symbol: "TST", marketCap: 100, liquidity: 50, websites: [] };
    const logs = ["Step 1", "Step 2", "Step 3"];

    getState().sync({ tokenResult: token as VerificationState["tokenResult"], logs });

    expect(getState().tokenResult).toEqual(token);
    expect(getState().logs).toEqual(logs);
    expect(getState().logs).toHaveLength(3);
  });
});

// ====================================================================
// reset() — restores all fields to initial defaults. Called when the
// token address changes to prevent stale data from the previous token
// bleeding into the next one.
// ====================================================================

describe("reset()", () => {
  test("restores all fields to defaults after sync", () => {
    // Fill the store with non-default values across every category
    getState().sync({
      tokenResult: {
        address: "abc",
        name: "T",
        symbol: "T",
        marketCap: 1,
        liquidity: 1,
        websites: [],
      } as VerificationState["tokenResult"],
      phase: "completed",
      extractionLoading: true,
      sseError: "something broke",
      logs: ["log1", "log2"],
      jobId: "job-456",
      isProcessing: true,
      isCompleted: true,
      formPhase: "completed",
    });

    // Verify the sync took effect
    expect(getState().phase).toBe("completed");
    expect(getState().logs).toHaveLength(2);

    // Reset and verify everything is back to defaults
    getState().reset();

    const state = getState();
    expect(state.tokenResult).toBeUndefined();
    expect(state.phase).toBe("idle");
    expect(state.extractionLoading).toBe(false);
    expect(state.sseError).toBeNull();
    expect(state.logs).toEqual([]);
    expect(state.jobId).toBeNull();
    expect(state.isProcessing).toBe(false);
    expect(state.isCompleted).toBe(false);
    expect(state.formPhase).toBe("idle");
  });

  test("handleVerify reverts to a no-op after reset", () => {
    const calls: string[] = [];
    getState().sync({ handleVerify: (addr) => calls.push(addr) });

    // Real function works before reset
    getState().handleVerify("token1", false);
    expect(calls).toEqual(["token1"]);

    // After reset, handleVerify is back to the no-op
    getState().reset();
    getState().handleVerify("token2", false);

    // No new call recorded — the no-op replaced the real function
    expect(calls).toEqual(["token1"]);
  });

  test("sync and reset actions themselves survive a reset", () => {
    getState().reset();

    // sync and reset should still be callable after a reset
    expect(typeof getState().sync).toBe("function");
    expect(typeof getState().reset).toBe("function");

    // And sync still works after reset
    getState().sync({ phase: "queued" });
    expect(getState().phase).toBe("queued");
  });
});
