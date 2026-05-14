import { deriveLifecycleState } from "@/features/verification/hooks/verificationLifecycle.utils";

import {
  mockQueueJobSummary,
  mockToken,
  mockTwitterAnalysis,
  mockVerificationPipelineResult,
  mockVerificationResult,
  mockVerificationStatusResponse,
} from "../../mocks/factories";

describe("deriveLifecycleState", () => {
  // Shorthand for a minimal input with defaults
  const derive = (overrides: Partial<Parameters<typeof deriveLifecycleState>[0]> = {}) =>
    deriveLifecycleState({
      statusData: undefined,
      phase: "idle",
      sseResult: null,
      jobData: undefined,
      ...overrides,
    });

  // ====================================================================
  // Boolean flags
  // ====================================================================

  describe("isExtracting", () => {
    test("true when phase is extracting", () => {
      expect(derive({ phase: "extracting" }).isExtracting).toBe(true);
    });

    test("false when phase is idle", () => {
      expect(derive({ phase: "idle" }).isExtracting).toBe(false);
    });
  });

  describe("isProcessing", () => {
    test("true when statusData.status is processing", () => {
      expect(derive({ statusData: mockVerificationStatusResponse({ status: "processing" }) }).isProcessing).toBe(true);
    });

    test("false when statusData is undefined", () => {
      expect(derive().isProcessing).toBe(false);
    });
  });

  describe("isQueued", () => {
    test("true when phase is queued and status is not completed", () => {
      const result = derive({
        phase: "queued",
        statusData: mockVerificationStatusResponse({ status: "queued" }),
      });
      expect(result.isQueued).toBe(true);
    });

    test("false when status is completed (even if phase is queued)", () => {
      const result = derive({
        phase: "queued",
        statusData: mockVerificationStatusResponse({ status: "completed" }),
      });
      expect(result.isQueued).toBe(false);
    });

    test("false when job failed", () => {
      const result = derive({
        phase: "queued",
        jobData: mockQueueJobSummary({ status: "failed" }),
      });
      expect(result.isQueued).toBe(false);
    });

    test("true when statusData.status is queued (even if phase is idle)", () => {
      const result = derive({
        phase: "idle",
        statusData: mockVerificationStatusResponse({ status: "queued" }),
      });
      expect(result.isQueued).toBe(true);
    });
  });

  describe("isCompleted", () => {
    test("true when status is completed", () => {
      const result = derive({
        statusData: mockVerificationStatusResponse({ status: "completed" }),
      });
      expect(result.isCompleted).toBe(true);
    });

    test("false when job failed", () => {
      const result = derive({
        statusData: mockVerificationStatusResponse({ status: "completed" }),
        jobData: mockQueueJobSummary({ status: "failed" }),
      });
      expect(result.isCompleted).toBe(false);
    });

    test("true when phase is completed with verificationResult", () => {
      const result = derive({
        phase: "completed",
        sseResult: mockVerificationPipelineResult({ verificationResult: mockVerificationResult() }),
      });
      expect(result.isCompleted).toBe(true);
    });

    test("false when phase is completed but no verificationResult", () => {
      const result = derive({
        phase: "completed",
        sseResult: mockVerificationPipelineResult({ verificationResult: null }),
      });
      expect(result.isCompleted).toBe(false);
    });
  });

  describe("isNoClaims", () => {
    test("true when statusData.status is no_claims", () => {
      expect(derive({ statusData: mockVerificationStatusResponse({ status: "no_claims" }) }).isNoClaims).toBe(true);
    });

    test("false when statusData.status is not_found", () => {
      expect(derive({ statusData: mockVerificationStatusResponse({ status: "not_found" }) }).isNoClaims).toBe(false);
    });

    test("false when statusData is undefined", () => {
      expect(derive().isNoClaims).toBe(false);
    });

    test("no_claims does not set isCompleted, isQueued, or isProcessing", () => {
      const result = derive({ statusData: mockVerificationStatusResponse({ status: "no_claims" }) });
      expect(result.isCompleted).toBe(false);
      expect(result.isQueued).toBe(false);
      expect(result.isProcessing).toBe(false);
    });
  });

  describe("isServiceError", () => {
    test("true when sseResult has status service_error", () => {
      const result = derive({ sseResult: mockVerificationPipelineResult({ status: "service_error" }) });
      expect(result.isServiceError).toBe(true);
    });

    test("true when statusData.status is service_error", () => {
      expect(derive({ statusData: mockVerificationStatusResponse({ status: "service_error" }) }).isServiceError).toBe(
        true,
      );
    });

    test("false when neither sseResult nor statusData reports service_error", () => {
      expect(derive().isServiceError).toBe(false);
    });

    test("suppresses isNoClaims so the two alerts cannot stack", () => {
      const result = derive({
        sseResult: mockVerificationPipelineResult({ status: "service_error" }),
        statusData: mockVerificationStatusResponse({ status: "no_claims" }),
      });
      expect(result.isServiceError).toBe(true);
      expect(result.isNoClaims).toBe(false);
    });
  });

  describe("isJobFailed", () => {
    test("true when jobData.status is failed", () => {
      expect(derive({ jobData: mockQueueJobSummary({ status: "failed" }) }).isJobFailed).toBe(true);
    });

    test("false when jobData is undefined", () => {
      expect(derive().isJobFailed).toBe(false);
    });

    test("false when jobData.status is completed", () => {
      expect(derive({ jobData: mockQueueJobSummary({ status: "completed" }) }).isJobFailed).toBe(false);
    });
  });

  describe("showRemoteProcessingNotice", () => {
    test("true when processing but not extracting", () => {
      const result = derive({
        statusData: mockVerificationStatusResponse({ status: "processing" }),
        phase: "idle",
      });
      expect(result.showRemoteProcessingNotice).toBe(true);
    });

    test("false when processing AND extracting", () => {
      const result = derive({
        statusData: mockVerificationStatusResponse({ status: "processing" }),
        phase: "extracting",
      });
      expect(result.showRemoteProcessingNotice).toBe(false);
    });

    test("false when not processing", () => {
      const result = derive({
        statusData: mockVerificationStatusResponse({ status: "completed" }),
      });
      expect(result.showRemoteProcessingNotice).toBe(false);
    });
  });

  // ====================================================================
  // Data merging
  // ====================================================================

  describe("data merging", () => {
    test("sseResult takes priority over statusData for tokenResult", () => {
      const sseToken = mockToken({ address: "sse-addr", name: "SSE Token" });
      const statusToken = mockToken({ address: "status-addr", name: "Status Token" });

      const result = derive({
        sseResult: mockVerificationPipelineResult({ tokenResult: sseToken }),
        statusData: mockVerificationStatusResponse({ status: "completed", tokenResult: statusToken }),
      });
      expect(result.tokenResult?.address).toBe("sse-addr");
    });

    test("falls back to statusData when sseResult is null", () => {
      const statusToken = mockToken({ address: "status-addr" });
      const result = derive({
        statusData: mockVerificationStatusResponse({ status: "completed", tokenResult: statusToken }),
      });
      expect(result.tokenResult?.address).toBe("status-addr");
    });

    test("verificationResult uses statusData when status is completed", () => {
      const statusVR = mockVerificationResult({ metadata: mockVerificationResult().metadata });
      const sseVR = mockVerificationResult({ metadata: { ...mockVerificationResult().metadata, runId: "sse-run" } });

      const result = derive({
        statusData: mockVerificationStatusResponse({ status: "completed", verificationResult: statusVR }),
        sseResult: mockVerificationPipelineResult({ verificationResult: sseVR }),
      });
      // When status is completed, statusData.verificationResult is preferred
      expect(result.verificationResult).toBe(statusVR);
    });

    test("verificationResult uses sseResult when status is not completed", () => {
      const sseVR = mockVerificationResult();

      const result = derive({
        statusData: mockVerificationStatusResponse({ status: "processing" }),
        sseResult: mockVerificationPipelineResult({ verificationResult: sseVR }),
      });
      expect(result.verificationResult).toBe(sseVR);
    });

    test("domainCheckResult and twitterResult prefer SSE over status", () => {
      const sseTwitter = mockTwitterAnalysis({ profile: { handle: "sse", bio: "", followers: 0 } });

      const result = derive({
        sseResult: mockVerificationPipelineResult({ twitterResult: sseTwitter }),
        statusData: mockVerificationStatusResponse({
          status: "completed",
          twitterResult: mockTwitterAnalysis(),
        }),
      });
      expect(result.twitterResult?.profile.handle).toBe("sse");
    });
  });
});
