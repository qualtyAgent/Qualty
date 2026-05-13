import type { VerificationPhase } from "@/features/verification/types";
import {
  buildVerificationActivityUpdates,
  buildVerificationAlerts,
  deriveVerificationFormState,
  deriveVerificationPanelFlags,
} from "@/pages/verificationDetailsPage.utils";

import {
  mockQueueJobSummary,
  mockTwitterAnalysis,
  mockVerificationResult,
  mockVerificationStatusResponse,
} from "../mocks/factories";

// ====================================================================
// deriveVerificationFormState
// ====================================================================
describe("deriveVerificationFormState", () => {
  const defaults = { isExtracting: false, isQueued: false, isProcessing: false, isCompleted: false };
  const call = (overrides: Partial<typeof defaults> = {}) => deriveVerificationFormState({ ...defaults, ...overrides });

  test("idle → Verify Token, enabled", () => {
    expect(call()).toEqual({ formDisabled: false, formButtonLabel: "Verify Token" });
  });

  test("extracting → Verifying..., disabled", () => {
    expect(call({ isExtracting: true })).toEqual({ formDisabled: true, formButtonLabel: "Verifying..." });
  });

  test("queued → Verifying..., disabled", () => {
    expect(call({ isQueued: true })).toEqual({ formDisabled: true, formButtonLabel: "Verifying..." });
  });

  test("isProcessing (remote) → Verify Token, disabled", () => {
    expect(call({ isProcessing: true })).toEqual({ formDisabled: true, formButtonLabel: "Verify Token" });
  });

  test("completed → Already Verified, enabled", () => {
    expect(call({ isCompleted: true })).toEqual({ formDisabled: false, formButtonLabel: "Already Verified" });
  });

  test("no_claims (not completed, not verifying) → Verify Token, enabled", () => {
    // isNoClaims is not an input to this function — the key assertion
    // is that the button remains "Verify Token" (not "Already Verified")
    // when the token is in no_claims state.
    expect(call()).toEqual({ formDisabled: false, formButtonLabel: "Verify Token" });
  });
});

// ====================================================================
// deriveVerificationPanelFlags
// ====================================================================
describe("deriveVerificationPanelFlags", () => {
  const vr = mockVerificationResult();
  const defaults = {
    verificationResult: null as typeof vr | null,
    isExtracting: false,
    isQueued: false,
    isProcessing: false,
    isCompleted: false,
  };
  const call = (overrides: Partial<typeof defaults> = {}) =>
    deriveVerificationPanelFlags({ ...defaults, ...overrides });

  test("both false when idle (no result, no active phase)", () => {
    expect(call()).toEqual({ showProcessingResultsPlaceholder: false, showFinalResults: false });
  });

  test("placeholder=true when extracting, no result", () => {
    expect(call({ isExtracting: true }).showProcessingResultsPlaceholder).toBe(true);
  });

  test("placeholder=true when queued, no result", () => {
    expect(call({ isQueued: true }).showProcessingResultsPlaceholder).toBe(true);
  });

  test("placeholder=true when processing, no result", () => {
    expect(call({ isProcessing: true }).showProcessingResultsPlaceholder).toBe(true);
  });

  test("placeholder=false when completed (regardless of result)", () => {
    expect(call({ isCompleted: true }).showProcessingResultsPlaceholder).toBe(false);
  });

  test("placeholder=false when result exists (even if extracting)", () => {
    expect(call({ verificationResult: vr, isExtracting: true }).showProcessingResultsPlaceholder).toBe(false);
  });

  test("finalResults=true when completed + result exists", () => {
    expect(call({ verificationResult: vr, isCompleted: true }).showFinalResults).toBe(true);
  });

  test("finalResults=false when completed + no result", () => {
    expect(call({ isCompleted: true }).showFinalResults).toBe(false);
  });

  test("finalResults=false when result exists but not completed", () => {
    expect(call({ verificationResult: vr, isExtracting: true }).showFinalResults).toBe(false);
  });
});

// ====================================================================
// buildVerificationAlerts
// ====================================================================
describe("buildVerificationAlerts", () => {
  const defaults = {
    statusLoading: false,
    statusData: null as ReturnType<typeof mockVerificationStatusResponse> | null,
    showRemoteProcessingNotice: false,
    isExtracting: false,
    isNoClaims: false,
    isServiceError: false,
    twitterResult: null as ReturnType<typeof mockTwitterAnalysis> | null,
    sseError: null as string | null,
  };
  const call = (overrides: Partial<typeof defaults> = {}) => buildVerificationAlerts({ ...defaults, ...overrides });

  test("empty when all idle", () => {
    expect(call()).toEqual([]);
  });

  test("neutral loading alert when loading + no data", () => {
    const alerts = call({ statusLoading: true });
    expect(alerts).toHaveLength(1);
    expect(alerts[0].variant).toBe("neutral");
    expect(alerts[0].title).toBe("Checking existing verification state");
  });

  test("no loading alert when loading + data exists", () => {
    expect(call({ statusLoading: true, statusData: mockVerificationStatusResponse() })).toHaveLength(0);
  });

  test("neutral remote processing alert when showRemoteProcessingNotice", () => {
    const alerts = call({ showRemoteProcessingNotice: true });
    expect(alerts).toHaveLength(1);
    expect(alerts[0].variant).toBe("neutral");
    expect(alerts[0].title).toBe("Claim extraction in progress");
    expect(alerts[0].iconType).toBe("clock");
  });

  test("purple extracting alert when isExtracting", () => {
    const alerts = call({ isExtracting: true });
    expect(alerts).toHaveLength(1);
    expect(alerts[0].variant).toBe("purple");
    expect(alerts[0].title).toBe("Extracting token claims");
    expect(alerts[0].iconType).toBe("spinner");
  });

  test("no_claims alert with twitter handle when twitterResult exists", () => {
    const alerts = call({
      isNoClaims: true,
      twitterResult: mockTwitterAnalysis({ profile: { handle: "tokendev", bio: "", followers: 0 }, claims: [] }),
    });
    expect(alerts).toHaveLength(1);
    expect(alerts[0].variant).toBe("neutral");
    expect(alerts[0].title).toBe("No claims to verify");
    expect(alerts[0].description).toContain("@tokendev");
  });

  test("no_claims alert for no twitter linked when twitterResult is null", () => {
    const alerts = call({ isNoClaims: true, twitterResult: null });
    expect(alerts).toHaveLength(1);
    expect(alerts[0].variant).toBe("neutral");
    expect(alerts[0].title).toBe("No claims to verify");
    expect(alerts[0].description).toContain("No X account linked");
  });

  test("no no_claims alert when isNoClaims is false", () => {
    expect(call({ isNoClaims: false })).toEqual([]);
  });

  test("error alert when sseError set", () => {
    const alerts = call({ sseError: "Connection lost" });
    expect(alerts).toHaveLength(1);
    expect(alerts[0].variant).toBe("error");
    expect(alerts[0].description).toBe("Connection lost");
  });

  test("service_error short-circuits all other alerts and renders the generic copy", () => {
    const alerts = call({
      isServiceError: true,
      // These would normally produce alerts but should be suppressed:
      statusLoading: true,
      isExtracting: true,
      isNoClaims: true,
      sseError: "should not appear",
    });
    expect(alerts).toHaveLength(1);
    expect(alerts[0].variant).toBe("error");
    expect(alerts[0].title).toBe("Qualty is experiencing issues");
    expect(alerts[0].description).toContain("developers have been notified");
    // Crucially, the copy must not name the upstream
    expect(alerts[0].description).not.toMatch(/socialdata|twitter|x\.com/i);
  });

  test("multiple alerts can coexist", () => {
    const alerts = call({
      statusLoading: true,
      showRemoteProcessingNotice: true,
      isExtracting: true,
      isNoClaims: true,
      sseError: "Error",
    });
    expect(alerts).toHaveLength(5);
  });
});

// ====================================================================
// buildVerificationActivityUpdates
// ====================================================================
describe("buildVerificationActivityUpdates", () => {
  const defaults = {
    phase: "idle" as VerificationPhase,
    logs: [] as string[],
    statusData: null as ReturnType<typeof mockVerificationStatusResponse> | null,
    jobData: null as ReturnType<typeof mockQueueJobSummary> | null,
    sseError: null as string | null,
  };
  const call = (overrides: Partial<typeof defaults> = {}) =>
    buildVerificationActivityUpdates({ ...defaults, ...overrides });

  test("empty when idle", () => {
    expect(call().activityUpdates).toEqual([]);
  });

  test("deduplicates consecutive log lines", () => {
    expect(call({ phase: "extracting", logs: ["A", "A", "B"] }).activityUpdates).toEqual(["A", "B"]);
  });

  test("Queued for verification when job is waiting", () => {
    expect(
      call({ phase: "queued", logs: ["log1"], jobData: mockQueueJobSummary({ status: "waiting" }) }).activityUpdates,
    ).toContain("Queued for verification");
  });

  test("Verification in progress when job is active", () => {
    expect(
      call({ phase: "completed", logs: ["log1"], jobData: mockQueueJobSummary({ status: "active" }) }).activityUpdates,
    ).toContain("Verification in progress");
  });

  test("Verification complete when status=completed + has active work", () => {
    expect(
      call({ phase: "completed", logs: ["log1"], statusData: mockVerificationStatusResponse({ status: "completed" }) })
        .activityUpdates,
    ).toContain("Verification complete");
  });

  test("Loading/loaded messages when completed with no active work", () => {
    const { activityUpdates } = call({ statusData: mockVerificationStatusResponse({ status: "completed" }) });
    expect(activityUpdates).toContain("Loading verification data");
    expect(activityUpdates).toContain("Verification data loaded");
  });

  test("Verification failed on sseError", () => {
    expect(call({ phase: "completed", sseError: "Error" }).activityUpdates).toContain("Verification failed");
  });

  test("isActivityLive=true when extracting", () => {
    expect(call({ phase: "extracting" }).isActivityLive).toBe(true);
  });

  test("isActivityLive=true when job is active", () => {
    expect(call({ jobData: mockQueueJobSummary({ status: "active" }) }).isActivityLive).toBe(true);
  });

  test("isActivityLive=false when completed", () => {
    expect(
      call({ phase: "completed", statusData: mockVerificationStatusResponse({ status: "completed" }) }).isActivityLive,
    ).toBe(false);
  });
});
