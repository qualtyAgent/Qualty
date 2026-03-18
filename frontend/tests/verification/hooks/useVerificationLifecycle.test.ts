import { renderHook } from "vitest-browser-react";

import { queryKeys } from "@/api/queryKeys";
import { useVerificationLifecycle } from "@/features/verification/hooks/useVerificationLifecycle";
import { useVerificationStore } from "@/features/verification/store";

import { createQueryWrapper, resetVerificationStore } from "../../helpers/render";
import {
  mockQueueJobSummary,
  mockVerificationPipelineResult,
  mockVerificationStatusResponse,
} from "../../mocks/factories";

// --- Mocks for sub-hooks and router ---

const mockNavigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => mockNavigate,
}));

// Track the mock state for each sub-hook so tests can control them
let mockStatusData: ReturnType<typeof mockVerificationStatusResponse> | undefined;
let mockStatusLoading = false;

vi.mock("@/features/verification/hooks/useVerificationStatus", () => ({
  useVerificationStatus: () => ({
    data: mockStatusData,
    isLoading: mockStatusLoading,
  }),
}));

const mockExtractAndEnqueue = vi.fn();
const mockResetExtraction = vi.fn();
let mockPhase: "idle" | "extracting" | "queued" | "completed" = "idle";
let mockSseResult: ReturnType<typeof mockVerificationPipelineResult> | null = null;
let mockSseError: string | null = null;
let mockLogs: string[] = [];

vi.mock("@/features/verification/hooks/useExtractAndEnqueue", () => ({
  useExtractAndEnqueue: () => ({
    extractAndEnqueue: mockExtractAndEnqueue,
    reset: mockResetExtraction,
    phase: mockPhase,
    loading: mockPhase === "extracting",
    result: mockSseResult,
    error: mockSseError,
    logs: mockLogs,
  }),
}));

let mockJobData: ReturnType<typeof mockQueueJobSummary> | undefined;

vi.mock("@/features/verification/hooks/useJobStatus", () => ({
  useJobStatus: () => ({
    data: mockJobData,
  }),
}));

describe("useVerificationLifecycle", () => {
  beforeEach(() => {
    // Reset all mock state
    mockNavigate.mockReset();
    mockExtractAndEnqueue.mockReset();
    mockResetExtraction.mockReset();

    mockStatusData = undefined;
    mockStatusLoading = false;
    mockPhase = "idle";
    mockSseResult = null;
    mockSseError = null;
    mockLogs = [];
    mockJobData = undefined;

    resetVerificationStore();
  });

  // Helper to render the hook with a fresh QueryClient
  const renderLifecycle = async (address = "addr1", forceFromUrl = false) => {
    const { Wrapper } = createQueryWrapper();
    return renderHook(() => useVerificationLifecycle({ address, forceFromUrl }), { wrapper: Wrapper });
  };

  // ====================================================================
  // Derived state → synced to Zustand store
  // ====================================================================

  describe("derived state (synced to store)", () => {
    test("isExtracting = true when phase is extracting", async () => {
      mockPhase = "extracting";
      mockStatusData = mockVerificationStatusResponse({ status: "not_found" });
      await renderLifecycle();

      await vi.waitFor(() => {
        expect(useVerificationStore.getState().isExtracting).toBe(true);
      });
    });

    test("isProcessing = true when statusData.status is processing", async () => {
      mockStatusData = mockVerificationStatusResponse({ status: "processing" });
      await renderLifecycle();

      await vi.waitFor(() => {
        expect(useVerificationStore.getState().isProcessing).toBe(true);
      });
    });

    test("isQueued = true when phase is queued and status is not completed", async () => {
      mockPhase = "queued";
      mockStatusData = mockVerificationStatusResponse({ status: "queued" });
      await renderLifecycle();

      await vi.waitFor(() => {
        expect(useVerificationStore.getState().isQueued).toBe(true);
      });
    });

    test("isQueued = false when status is completed (even if phase is queued)", async () => {
      mockPhase = "queued";
      mockStatusData = mockVerificationStatusResponse({ status: "completed" });
      await renderLifecycle();

      await vi.waitFor(() => {
        expect(useVerificationStore.getState().isQueued).toBe(false);
      });
    });

    test("isQueued = false when job failed", async () => {
      mockPhase = "queued";
      mockJobData = mockQueueJobSummary({ status: "failed" });
      await renderLifecycle();

      await vi.waitFor(() => {
        expect(useVerificationStore.getState().isQueued).toBe(false);
      });
    });

    test("isCompleted = true when status is completed", async () => {
      mockStatusData = mockVerificationStatusResponse({ status: "completed" });
      await renderLifecycle();

      await vi.waitFor(() => {
        expect(useVerificationStore.getState().isCompleted).toBe(true);
      });
    });

    test("isCompleted = false when job failed", async () => {
      mockStatusData = mockVerificationStatusResponse({ status: "completed" });
      mockJobData = mockQueueJobSummary({ status: "failed" });
      await renderLifecycle();

      await vi.waitFor(() => {
        expect(useVerificationStore.getState().isCompleted).toBe(false);
      });
    });

    test("showRemoteProcessingNotice = true when processing but not extracting", async () => {
      mockStatusData = mockVerificationStatusResponse({ status: "processing" });
      mockPhase = "idle";
      await renderLifecycle();

      await vi.waitFor(() => {
        expect(useVerificationStore.getState().showRemoteProcessingNotice).toBe(true);
      });
    });

    test("showRemoteProcessingNotice = false when processing AND extracting", async () => {
      mockStatusData = mockVerificationStatusResponse({ status: "processing" });
      mockPhase = "extracting";
      await renderLifecycle();

      await vi.waitFor(() => {
        expect(useVerificationStore.getState().showRemoteProcessingNotice).toBe(false);
      });
    });

    test("sseResult takes priority over statusData for tokenResult", async () => {
      const sseToken = {
        address: "sse-addr",
        name: "SSE Token",
        symbol: "SSE",
        marketCap: 1,
        liquidity: 1,
        websites: [],
      };
      const statusToken = {
        address: "status-addr",
        name: "Status Token",
        symbol: "STA",
        marketCap: 2,
        liquidity: 2,
        websites: [],
      };
      mockSseResult = mockVerificationPipelineResult({ tokenResult: sseToken });
      mockStatusData = mockVerificationStatusResponse({ status: "completed", tokenResult: statusToken });
      await renderLifecycle();

      await vi.waitFor(() => {
        expect(useVerificationStore.getState().tokenResult?.address).toBe("sse-addr");
      });
    });
  });

  // ====================================================================
  // Auto-start extraction
  // ====================================================================

  describe("auto-start extraction", () => {
    test("status=not_found → calls extractAndEnqueue(address, false)", async () => {
      mockStatusData = mockVerificationStatusResponse({ status: "not_found" });
      await renderLifecycle("addr1");

      await vi.waitFor(() => {
        expect(mockExtractAndEnqueue).toHaveBeenCalledWith("addr1", false);
      });
    });

    test("forceFromUrl=true → calls extractAndEnqueue(address, true)", async () => {
      mockStatusData = mockVerificationStatusResponse({ status: "completed" });
      await renderLifecycle("addr1", true);

      await vi.waitFor(() => {
        expect(mockExtractAndEnqueue).toHaveBeenCalledWith("addr1", true);
      });
    });

    test("status=completed (no force) → does NOT call extractAndEnqueue", async () => {
      mockStatusData = mockVerificationStatusResponse({ status: "completed" });
      await renderLifecycle("addr1", false);

      // Wait a tick to ensure no extraction was triggered
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(mockExtractAndEnqueue).not.toHaveBeenCalled();
    });

    test("status=processing → does NOT call extractAndEnqueue", async () => {
      mockStatusData = mockVerificationStatusResponse({ status: "processing" });
      await renderLifecycle("addr1", false);

      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(mockExtractAndEnqueue).not.toHaveBeenCalled();
    });
  });

  // ====================================================================
  // handleVerify
  // ====================================================================

  describe("handleVerify", () => {
    test("same address + force → starts extraction even when already triggered", async () => {
      // Status is not_found → auto-start triggers extraction.
      // Then calling handleVerify with force should re-trigger.
      mockStatusData = mockVerificationStatusResponse({ status: "not_found" });
      const { result } = await renderLifecycle("addr1");

      // Wait for auto-start to fire
      await vi.waitFor(() => {
        expect(mockExtractAndEnqueue).toHaveBeenCalled();
      });

      mockExtractAndEnqueue.mockReset();
      mockResetExtraction.mockReset();
      result.current.handleVerify("addr1", true);

      expect(mockResetExtraction).toHaveBeenCalled();
      expect(mockExtractAndEnqueue).toHaveBeenCalledWith("addr1", true);
    });

    test("same address + completed + no force → no-op", async () => {
      mockStatusData = mockVerificationStatusResponse({ status: "completed" });
      const { result } = await renderLifecycle("addr1");

      await vi.waitFor(() => {
        expect(useVerificationStore.getState().isCompleted).toBe(true);
      });

      mockExtractAndEnqueue.mockReset();
      result.current.handleVerify("addr1", false);

      expect(mockExtractAndEnqueue).not.toHaveBeenCalled();
    });

    test("same address + force → resets and re-extracts", async () => {
      mockStatusData = mockVerificationStatusResponse({ status: "completed" });
      const { result } = await renderLifecycle("addr1");

      await vi.waitFor(() => {
        expect(useVerificationStore.getState().isCompleted).toBe(true);
      });

      mockExtractAndEnqueue.mockReset();
      result.current.handleVerify("addr1", true);

      expect(mockResetExtraction).toHaveBeenCalled();
      expect(mockExtractAndEnqueue).toHaveBeenCalledWith("addr1", true);
    });

    test("different address → navigates", async () => {
      mockStatusData = mockVerificationStatusResponse({ status: "completed" });
      const { result } = await renderLifecycle("addr1");

      result.current.handleVerify("addr2", false);

      expect(mockNavigate).toHaveBeenCalledWith(
        expect.objectContaining({
          to: "/dashboard/$address",
          params: { address: "addr2" },
          search: { force: false },
        }),
      );
    });

    test("empty address → no-op", async () => {
      mockStatusData = mockVerificationStatusResponse({ status: "not_found" });
      const { result } = await renderLifecycle("addr1");

      mockExtractAndEnqueue.mockReset();
      result.current.handleVerify("   ", false);

      expect(mockExtractAndEnqueue).not.toHaveBeenCalled();
      expect(mockNavigate).not.toHaveBeenCalled();
    });
  });

  // ====================================================================
  // Effects
  // ====================================================================

  describe("effects", () => {
    test("address change → resets extraction state and store", async () => {
      mockStatusData = mockVerificationStatusResponse({ status: "not_found" });
      let currentAddress = "addr1";
      const { Wrapper } = createQueryWrapper();

      const { rerender } = await renderHook(
        () => useVerificationLifecycle({ address: currentAddress, forceFromUrl: false }),
        { wrapper: Wrapper },
      );

      // Wait for auto-start extraction on addr1
      await vi.waitFor(() => {
        expect(mockExtractAndEnqueue).toHaveBeenCalledWith("addr1", false);
      });

      mockExtractAndEnqueue.mockReset();
      mockResetExtraction.mockReset();

      // Change to a different address
      currentAddress = "addr2";
      await rerender();

      await vi.waitFor(() => {
        expect(mockResetExtraction).toHaveBeenCalled();
      });
    });

    test("SSE result with jobId → patches status cache to queued", async () => {
      mockStatusData = mockVerificationStatusResponse({ status: "completed" });
      mockSseResult = mockVerificationPipelineResult({ jobId: "job-1" });
      mockPhase = "queued";

      const { Wrapper, queryClient } = createQueryWrapper();
      const setDataSpy = vi.spyOn(queryClient, "setQueryData");

      await renderHook(() => useVerificationLifecycle({ address: "addr1", forceFromUrl: false }), {
        wrapper: Wrapper,
      });

      await vi.waitFor(() => {
        expect(setDataSpy).toHaveBeenCalled();
      });

      // Verify the updater merges "queued" status with the jobId
      const [key, updater] = setDataSpy.mock.calls[0];
      expect(key).toEqual(queryKeys.verificationStatus("addr1"));
      const patched = (updater as (old: unknown) => unknown)({ status: "completed" });
      expect(patched).toMatchObject({ status: "queued", jobId: "job-1" });
    });

    test("SSE completion with no jobId/verificationResult → invalidates status query", async () => {
      mockStatusData = mockVerificationStatusResponse({ status: "processing" });
      mockPhase = "completed";
      mockSseResult = mockVerificationPipelineResult();

      const { Wrapper, queryClient } = createQueryWrapper();
      const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

      await renderHook(() => useVerificationLifecycle({ address: "addr1", forceFromUrl: false }), {
        wrapper: Wrapper,
      });

      await vi.waitFor(() => {
        expect(invalidateSpy).toHaveBeenCalledWith({
          queryKey: queryKeys.verificationStatus("addr1"),
        });
      });
    });

    test("SSE completion with jobId → does NOT invalidate status query", async () => {
      mockStatusData = mockVerificationStatusResponse({ status: "queued" });
      mockPhase = "completed";
      mockSseResult = mockVerificationPipelineResult({ jobId: "job-1" });

      const { Wrapper, queryClient } = createQueryWrapper();
      const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

      await renderHook(() => useVerificationLifecycle({ address: "addr1", forceFromUrl: false }), {
        wrapper: Wrapper,
      });

      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(invalidateSpy).not.toHaveBeenCalled();
    });

    test("auto-start does not re-trigger for same address after status flicker", async () => {
      mockStatusData = mockVerificationStatusResponse({ status: "not_found" });
      let currentStatus = "not_found";
      const { Wrapper } = createQueryWrapper();

      const { rerender } = await renderHook(
        () => {
          // Update mock before each render so the hook sees the new status
          mockStatusData = mockVerificationStatusResponse({ status: currentStatus as "not_found" | "processing" });
          return useVerificationLifecycle({ address: "addr1", forceFromUrl: false });
        },
        { wrapper: Wrapper },
      );

      // Wait for initial auto-start
      await vi.waitFor(() => {
        expect(mockExtractAndEnqueue).toHaveBeenCalledWith("addr1", false);
      });
      mockExtractAndEnqueue.mockReset();

      // Status flickers: not_found → processing → not_found
      currentStatus = "processing";
      await rerender();
      currentStatus = "not_found";
      await rerender();

      // Should NOT re-trigger extraction for the same address
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(mockExtractAndEnqueue).not.toHaveBeenCalled();
    });
  });

  // ====================================================================
  // handleVerify edge cases
  // ====================================================================

  describe("handleVerify edge cases", () => {
    test("same address + already triggered + no force → no-op", async () => {
      mockStatusData = mockVerificationStatusResponse({ status: "not_found" });
      const { result } = await renderLifecycle("addr1");

      // Wait for auto-start (sets triggeredSseAddress = "addr1")
      await vi.waitFor(() => {
        expect(mockExtractAndEnqueue).toHaveBeenCalledWith("addr1", false);
      });

      mockExtractAndEnqueue.mockReset();
      mockResetExtraction.mockReset();

      // handleVerify same address, no force — already triggered, not completed
      result.current.handleVerify("addr1", false);

      expect(mockExtractAndEnqueue).not.toHaveBeenCalled();
      expect(mockResetExtraction).not.toHaveBeenCalled();
    });
  });
});
