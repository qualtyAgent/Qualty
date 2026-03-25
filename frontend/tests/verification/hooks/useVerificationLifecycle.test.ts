import { renderHook } from "vitest-browser-react";

import { queryKeys } from "@/api/queryKeys";
import { useVerificationLifecycle } from "@/features/verification/hooks/useVerificationLifecycle";
import { useVerificationStore } from "@/features/verification/store";

import { createQueryWrapper, resetVerificationStore } from "../../helpers/render";
import { mockVerificationPipelineResult, mockVerificationStatusResponse } from "../../mocks/factories";

// --- Mocks ---

const mockNavigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => mockNavigate,
}));

// Mock at the API level so the real hooks (useVerificationStatus,
// useExtractAndEnqueue, useJobStatus) execute and contribute to V8 coverage.
const fetchVerificationStatusMock = vi.fn();
const fetchJobStatusMock = vi.fn();
const verifyTokenMock = vi.fn();

vi.mock("@/api", () => ({
  fetchVerificationStatus: (...args: unknown[]) => fetchVerificationStatusMock(...args),
  fetchJobStatus: (...args: unknown[]) => fetchJobStatusMock(...args),
  verifyToken: (...args: unknown[]) => verifyTokenMock(...args),
}));

describe("useVerificationLifecycle", () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    fetchVerificationStatusMock.mockReset();
    fetchJobStatusMock.mockReset();
    verifyTokenMock.mockReset();

    // Default: status endpoint returns not_found, verifyToken never resolves
    fetchVerificationStatusMock.mockResolvedValue(mockVerificationStatusResponse({ status: "not_found" }));
    verifyTokenMock.mockReturnValue(new Promise(() => {}));

    resetVerificationStore();
  });

  const renderLifecycle = async (address = "addr1", forceFromUrl = false) => {
    const { Wrapper, queryClient } = createQueryWrapper();
    const hook = await renderHook(() => useVerificationLifecycle({ address, forceFromUrl }), { wrapper: Wrapper });
    return { ...hook, queryClient };
  };

  // ====================================================================
  // Derived state integration — verifies the pure utility is wired
  // correctly by checking a representative flag via the store.
  // Exhaustive derived state tests are in pure-verificationLifecycle.test.ts.
  // ====================================================================

  describe("derived state (synced to store)", () => {
    test("isExtracting = true while SSE extraction is in flight", async () => {
      // verifyToken stays pending (default mock) → phase stays "extracting"
      await renderLifecycle();

      await vi.waitFor(() => {
        expect(useVerificationStore.getState().isExtracting).toBe(true);
      });
    });

    test("isProcessing = true when status is processing", async () => {
      fetchVerificationStatusMock.mockResolvedValue(mockVerificationStatusResponse({ status: "processing" }));
      await renderLifecycle();

      await vi.waitFor(() => {
        expect(useVerificationStore.getState().isProcessing).toBe(true);
      });
    });

    test("isCompleted = true when status is completed", async () => {
      fetchVerificationStatusMock.mockResolvedValue(mockVerificationStatusResponse({ status: "completed" }));
      await renderLifecycle();

      await vi.waitFor(() => {
        expect(useVerificationStore.getState().isCompleted).toBe(true);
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
      fetchVerificationStatusMock.mockResolvedValue(mockVerificationStatusResponse({ status: "not_found" }));
      verifyTokenMock.mockResolvedValue(mockVerificationPipelineResult({ tokenResult: sseToken }));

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
    test("status=not_found → triggers verifyToken(address, false)", async () => {
      await renderLifecycle("addr1");

      await vi.waitFor(() => {
        expect(verifyTokenMock).toHaveBeenCalledWith("addr1", false, expect.any(Function));
      });
    });

    test("forceFromUrl=true → triggers verifyToken(address, true)", async () => {
      fetchVerificationStatusMock.mockResolvedValue(mockVerificationStatusResponse({ status: "completed" }));
      await renderLifecycle("addr1", true);

      await vi.waitFor(() => {
        expect(verifyTokenMock).toHaveBeenCalledWith("addr1", true, expect.any(Function));
      });
    });

    test("status=completed (no force) → does NOT trigger verifyToken", async () => {
      fetchVerificationStatusMock.mockResolvedValue(mockVerificationStatusResponse({ status: "completed" }));
      await renderLifecycle("addr1", false);

      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(verifyTokenMock).not.toHaveBeenCalled();
    });

    test("status=processing → does NOT trigger verifyToken", async () => {
      fetchVerificationStatusMock.mockResolvedValue(mockVerificationStatusResponse({ status: "processing" }));
      await renderLifecycle("addr1", false);

      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(verifyTokenMock).not.toHaveBeenCalled();
    });
  });

  // ====================================================================
  // handleVerify
  // ====================================================================

  describe("handleVerify", () => {
    test("same address + force → starts extraction even when already triggered", async () => {
      const { result } = await renderLifecycle("addr1");

      // Wait for auto-start to fire
      await vi.waitFor(() => {
        expect(verifyTokenMock).toHaveBeenCalled();
      });

      verifyTokenMock.mockClear();
      result.current.handleVerify("addr1", true);

      await vi.waitFor(() => {
        expect(verifyTokenMock).toHaveBeenCalledWith("addr1", true, expect.any(Function));
      });
    });

    test("same address + completed + no force → no-op", async () => {
      fetchVerificationStatusMock.mockResolvedValue(mockVerificationStatusResponse({ status: "completed" }));
      const { result } = await renderLifecycle("addr1");

      await vi.waitFor(() => {
        expect(useVerificationStore.getState().isCompleted).toBe(true);
      });

      verifyTokenMock.mockClear();
      result.current.handleVerify("addr1", false);

      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(verifyTokenMock).not.toHaveBeenCalled();
    });

    test("same address + force → re-extracts", async () => {
      fetchVerificationStatusMock.mockResolvedValue(mockVerificationStatusResponse({ status: "completed" }));
      const { result } = await renderLifecycle("addr1");

      await vi.waitFor(() => {
        expect(useVerificationStore.getState().isCompleted).toBe(true);
      });

      result.current.handleVerify("addr1", true);

      await vi.waitFor(() => {
        expect(verifyTokenMock).toHaveBeenCalledWith("addr1", true, expect.any(Function));
      });
    });

    test("different address → navigates", async () => {
      fetchVerificationStatusMock.mockResolvedValue(mockVerificationStatusResponse({ status: "completed" }));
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
      const { result } = await renderLifecycle("addr1");

      // Wait for auto-start to fire first (status=not_found triggers extraction)
      await vi.waitFor(() => {
        expect(verifyTokenMock).toHaveBeenCalled();
      });

      verifyTokenMock.mockClear();
      result.current.handleVerify("   ", false);

      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(verifyTokenMock).not.toHaveBeenCalled();
      expect(mockNavigate).not.toHaveBeenCalled();
    });
  });

  // ====================================================================
  // Effects
  // ====================================================================

  describe("effects", () => {
    test("address change → resets store", async () => {
      let currentAddress = "addr1";
      const { Wrapper } = createQueryWrapper();

      const { rerender } = await renderHook(
        () => useVerificationLifecycle({ address: currentAddress, forceFromUrl: false }),
        { wrapper: Wrapper },
      );

      // Wait for auto-start extraction on addr1
      await vi.waitFor(() => {
        expect(verifyTokenMock).toHaveBeenCalledWith("addr1", false, expect.any(Function));
      });

      // Change to a different address
      currentAddress = "addr2";
      await rerender();

      // Store should be reset — isExtracting might be true again for the new address
      await vi.waitFor(() => {
        const state = useVerificationStore.getState();
        // The reset should have cleared previous data; new extraction may start
        expect(state.tokenResult).toBeUndefined();
      });
    });

    test("SSE result with jobId → patches status cache to queued", async () => {
      verifyTokenMock.mockResolvedValue(mockVerificationPipelineResult({ jobId: "job-1" }));
      fetchJobStatusMock.mockResolvedValue({ jobId: "job-1", status: "waiting", progress: null });

      const { queryClient } = await renderLifecycle("addr1");
      const setDataSpy = vi.spyOn(queryClient, "setQueryData");

      await vi.waitFor(() => {
        expect(setDataSpy).toHaveBeenCalled();
      });

      // Verify the updater patches status to "queued" with the jobId
      const call = setDataSpy.mock.calls.find(
        ([key]) => JSON.stringify(key) === JSON.stringify(queryKeys.verificationStatus("addr1")),
      );
      expect(call).toBeDefined();
      const updater = call![1] as (old: unknown) => unknown;
      const patched = updater({ status: "completed" });
      expect(patched).toMatchObject({ status: "queued", jobId: "job-1" });
    });

    test("SSE completion with no jobId/verificationResult → invalidates status query", async () => {
      verifyTokenMock.mockResolvedValue(mockVerificationPipelineResult());
      const { queryClient } = await renderLifecycle("addr1");
      const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

      await vi.waitFor(() => {
        expect(invalidateSpy).toHaveBeenCalledWith({
          queryKey: queryKeys.verificationStatus("addr1"),
        });
      });
    });

    test("SSE completion with verificationResult (no jobId) → does NOT invalidate status query", async () => {
      const vr = { verdicts: [], metadata: { stepsUsed: 0, totalTimeMs: 0, apiCost: 0, llmCalls: 0, runId: "r" } };
      verifyTokenMock.mockResolvedValue(mockVerificationPipelineResult({ verificationResult: vr }));

      const { queryClient } = await renderLifecycle("addr1");
      const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

      await vi.waitFor(() => {
        expect(useVerificationStore.getState().isCompleted).toBe(true);
      });

      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(invalidateSpy).not.toHaveBeenCalled();
    });

    test("SSE completion with jobId → does NOT invalidate status query", async () => {
      verifyTokenMock.mockResolvedValue(mockVerificationPipelineResult({ jobId: "job-1" }));
      fetchJobStatusMock.mockResolvedValue({ jobId: "job-1", status: "waiting", progress: null });

      const { queryClient } = await renderLifecycle("addr1");
      const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

      // Wait for the SSE to complete and effects to fire
      await vi.waitFor(() => {
        expect(useVerificationStore.getState().phase).toBe("queued");
      });

      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(invalidateSpy).not.toHaveBeenCalled();
    });

    test("auto-start does not re-trigger for same address after status flicker", async () => {
      let currentStatus: "not_found" | "processing" = "not_found";
      fetchVerificationStatusMock.mockImplementation(() =>
        Promise.resolve(mockVerificationStatusResponse({ status: currentStatus })),
      );

      const { Wrapper } = createQueryWrapper();
      const { rerender } = await renderHook(() => useVerificationLifecycle({ address: "addr1", forceFromUrl: false }), {
        wrapper: Wrapper,
      });

      // Wait for initial auto-start
      await vi.waitFor(() => {
        expect(verifyTokenMock).toHaveBeenCalledWith("addr1", false, expect.any(Function));
      });
      verifyTokenMock.mockClear();

      // Status flickers: not_found → processing → not_found
      currentStatus = "processing";
      await rerender();
      currentStatus = "not_found";
      await rerender();

      // Should NOT re-trigger extraction for the same address
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(verifyTokenMock).not.toHaveBeenCalled();
    });
  });

  // ====================================================================
  // handleVerify edge cases
  // ====================================================================

  describe("handleVerify edge cases", () => {
    test("same address + already triggered + no force → no-op", async () => {
      const { result } = await renderLifecycle("addr1");

      // Wait for auto-start
      await vi.waitFor(() => {
        expect(verifyTokenMock).toHaveBeenCalledWith("addr1", false, expect.any(Function));
      });

      verifyTokenMock.mockClear();

      // handleVerify same address, no force — already triggered, not completed
      result.current.handleVerify("addr1", false);

      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(verifyTokenMock).not.toHaveBeenCalled();
    });
  });
});
