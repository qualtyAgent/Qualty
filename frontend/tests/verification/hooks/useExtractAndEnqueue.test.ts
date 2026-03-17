import { renderHook } from "vitest-browser-react";

import { useExtractAndEnqueue } from "@/features/verification/hooks/useExtractAndEnqueue";

import { createQueryWrapper } from "../../helpers/render";
import { mockVerificationPipelineResult } from "../../mocks/factories";

const verifyTokenMock = vi.fn();
vi.mock("@/api", () => ({
  verifyToken: (...args: unknown[]) => verifyTokenMock(...args),
}));

describe("useExtractAndEnqueue", () => {
  beforeEach(() => {
    verifyTokenMock.mockReset();
  });

  test("initial state: phase=idle, result=null, error=null, loading=false", async () => {
    const { Wrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useExtractAndEnqueue(), { wrapper: Wrapper });

    expect(result.current.phase).toBe("idle");
    expect(result.current.result).toBeNull();
    expect(result.current.error).toBeNull();
    expect(result.current.loading).toBe(false);
  });

  test("extractAndEnqueue → phase transitions to extracting, loading=true", async () => {
    verifyTokenMock.mockReturnValue(new Promise(() => {}));
    const { Wrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useExtractAndEnqueue(), { wrapper: Wrapper });

    result.current.extractAndEnqueue("addr1", false);

    await vi.waitFor(() => {
      expect(result.current.phase).toBe("extracting");
      expect(result.current.loading).toBe(true);
    });
  });

  test("result with jobId → phase=queued", async () => {
    const pipelineResult = mockVerificationPipelineResult({ jobId: "job-456" });
    verifyTokenMock.mockResolvedValue(pipelineResult);
    const { Wrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useExtractAndEnqueue(), { wrapper: Wrapper });

    result.current.extractAndEnqueue("addr1", false);

    await vi.waitFor(() => {
      expect(result.current.phase).toBe("queued");
    });
    expect(result.current.result?.jobId).toBe("job-456");
    expect(result.current.loading).toBe(false);
  });

  test("result with verificationResult (no jobId) → phase=completed", async () => {
    const pipelineResult = mockVerificationPipelineResult({
      jobId: undefined,
      cacheStatus: "full_cache",
    });
    verifyTokenMock.mockResolvedValue(pipelineResult);
    const { Wrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useExtractAndEnqueue(), { wrapper: Wrapper });

    result.current.extractAndEnqueue("addr1", false);

    await vi.waitFor(() => {
      expect(result.current.phase).toBe("completed");
    });
    expect(result.current.loading).toBe(false);
  });

  test("error → phase=completed, error set", async () => {
    verifyTokenMock.mockRejectedValue(new Error("Server error"));
    const { Wrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useExtractAndEnqueue(), { wrapper: Wrapper });

    result.current.extractAndEnqueue("addr1", false);

    await vi.waitFor(() => {
      expect(result.current.phase).toBe("completed");
    });
    expect(result.current.error).toBe("Server error");
    expect(result.current.result).toBeNull();
  });

  test("unknown error uses fallback message", async () => {
    verifyTokenMock.mockRejectedValue(42);
    const { Wrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useExtractAndEnqueue(), { wrapper: Wrapper });

    result.current.extractAndEnqueue("addr1", false);

    await vi.waitFor(() => {
      expect(result.current.error).toBe("Verification failed. Please try again.");
    });
  });

  test("reset() clears all state", async () => {
    verifyTokenMock.mockResolvedValue(mockVerificationPipelineResult({ jobId: "job-x" }));
    const { Wrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useExtractAndEnqueue(), { wrapper: Wrapper });

    result.current.extractAndEnqueue("addr1", false);
    await vi.waitFor(() => expect(result.current.phase).toBe("queued"));

    result.current.reset();
    await vi.waitFor(() => {
      expect(result.current.phase).toBe("idle");
    });
    expect(result.current.result).toBeNull();
    expect(result.current.error).toBeNull();
    expect(result.current.logs).toEqual([]);
    expect(result.current.loading).toBe(false);
  });

  test("empty address is ignored", async () => {
    const { Wrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useExtractAndEnqueue(), { wrapper: Wrapper });

    result.current.extractAndEnqueue("  ", false);
    expect(result.current.phase).toBe("idle");
    expect(verifyTokenMock).not.toHaveBeenCalled();
  });

  test("stale success from previous run is ignored", async () => {
    let resolveFirst!: (value: unknown) => void;
    const secondResult = mockVerificationPipelineResult({ jobId: "job-2" });

    verifyTokenMock
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(() => Promise.resolve(secondResult));

    const { Wrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useExtractAndEnqueue(), { wrapper: Wrapper });

    // Start first extraction (will hang)
    result.current.extractAndEnqueue("addr1", false);
    // Start second extraction immediately — bumps runId, making first stale
    result.current.extractAndEnqueue("addr1", true);

    // Second resolves immediately
    await vi.waitFor(() => {
      expect(result.current.phase).toBe("queued");
    });
    expect(result.current.result?.jobId).toBe("job-2");

    // Now resolve the stale first — should be ignored
    resolveFirst(mockVerificationPipelineResult({ jobId: "job-1" }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(result.current.result?.jobId).toBe("job-2");
  });

  test("stale error from previous run is ignored", async () => {
    let rejectFirst!: (reason: unknown) => void;

    verifyTokenMock
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectFirst = reject;
          }),
      )
      .mockImplementationOnce(() => Promise.resolve(mockVerificationPipelineResult({ jobId: "job-2" })));

    const { Wrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useExtractAndEnqueue(), { wrapper: Wrapper });

    result.current.extractAndEnqueue("addr1", false);
    result.current.extractAndEnqueue("addr1", true);

    await vi.waitFor(() => {
      expect(result.current.phase).toBe("queued");
    });

    // Reject the stale first — should be ignored
    rejectFirst(new Error("Stale error"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(result.current.error).toBeNull();
  });
});
