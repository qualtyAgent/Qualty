import { renderHook } from "vitest-browser-react";

import { useSprinterLifecycle } from "@/features/verification/hooks/useSprinterLifecycle";

import { createQueryWrapper } from "../../helpers/render";
import { mockSprintResult } from "../../mocks/factories";

// Mock the sprintToken API call
const sprintTokenMock = vi.fn();
vi.mock("@/api", () => ({
  sprintToken: (...args: unknown[]) => sprintTokenMock(...args),
}));

describe("useSprinterLifecycle", () => {
  beforeEach(() => {
    sprintTokenMock.mockReset();
  });

  test("initial state: phase=idle, result=null, error=null, logs=[]", async () => {
    const { Wrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useSprinterLifecycle(), { wrapper: Wrapper });

    expect(result.current.phase).toBe("idle");
    expect(result.current.result).toBeNull();
    expect(result.current.error).toBeNull();
    expect(result.current.logs).toEqual([]);
  });

  test("runSprint → phase transitions to extracting", async () => {
    // Never-resolving promise to keep the mutation in flight
    sprintTokenMock.mockReturnValue(new Promise(() => {}));
    const { Wrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useSprinterLifecycle(), { wrapper: Wrapper });

    result.current.runSprint("addr1", false);

    await vi.waitFor(() => {
      expect(result.current.phase).toBe("extracting");
    });
  });

  test("successful completion → phase=completed, result populated", async () => {
    const sprint = mockSprintResult();
    sprintTokenMock.mockResolvedValue(sprint);
    const { Wrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useSprinterLifecycle(), { wrapper: Wrapper });

    result.current.runSprint("addr1", false);

    await vi.waitFor(() => {
      expect(result.current.phase).toBe("completed");
    });
    expect(result.current.result).toEqual(sprint);
    expect(result.current.error).toBeNull();
  });

  test("error completion → phase=completed, error set, result null", async () => {
    sprintTokenMock.mockRejectedValue(new Error("Network timeout"));
    const { Wrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useSprinterLifecycle(), { wrapper: Wrapper });

    result.current.runSprint("addr1", false);

    await vi.waitFor(() => {
      expect(result.current.phase).toBe("completed");
    });
    expect(result.current.error).toBe("Network timeout");
    expect(result.current.result).toBeNull();
  });

  test("unknown error uses fallback message", async () => {
    sprintTokenMock.mockRejectedValue("string error");
    const { Wrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useSprinterLifecycle(), { wrapper: Wrapper });

    result.current.runSprint("addr1", false);

    await vi.waitFor(() => {
      expect(result.current.error).toBe("Sprint failed. Please try again.");
    });
  });

  test("reset() clears all state back to initial", async () => {
    const sprint = mockSprintResult();
    sprintTokenMock.mockResolvedValue(sprint);
    const { Wrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useSprinterLifecycle(), { wrapper: Wrapper });

    result.current.runSprint("addr1", false);
    await vi.waitFor(() => expect(result.current.phase).toBe("completed"));

    result.current.reset();
    await vi.waitFor(() => {
      expect(result.current.phase).toBe("idle");
    });
    expect(result.current.result).toBeNull();
    expect(result.current.error).toBeNull();
    expect(result.current.logs).toEqual([]);
  });

  test("empty/whitespace address is ignored", async () => {
    const { Wrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useSprinterLifecycle(), { wrapper: Wrapper });

    result.current.runSprint("   ", false);
    // Phase should remain idle since the empty address is ignored
    expect(result.current.phase).toBe("idle");
    expect(sprintTokenMock).not.toHaveBeenCalled();
  });

  test("stale success from previous run is ignored", async () => {
    let resolveFirst!: (value: unknown) => void;
    const secondResult = mockSprintResult({ durationMs: 2000 });

    sprintTokenMock
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(() => Promise.resolve(secondResult));

    const { Wrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useSprinterLifecycle(), { wrapper: Wrapper });

    // Start first scan (will hang)
    result.current.runSprint("addr1", false);
    // Start second scan immediately — bumps runId, making first stale
    result.current.runSprint("addr1", true);

    // Second resolves immediately
    await vi.waitFor(() => {
      expect(result.current.phase).toBe("completed");
    });
    expect(result.current.result?.durationMs).toBe(2000);

    // Now resolve the stale first — should be ignored
    resolveFirst(mockSprintResult({ durationMs: 999 }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(result.current.result?.durationMs).toBe(2000);
  });

  test("stale error from previous run is ignored", async () => {
    let rejectFirst!: (reason: unknown) => void;

    sprintTokenMock
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectFirst = reject;
          }),
      )
      .mockImplementationOnce(() => Promise.resolve(mockSprintResult()));

    const { Wrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useSprinterLifecycle(), { wrapper: Wrapper });

    result.current.runSprint("addr1", false);
    result.current.runSprint("addr1", true);

    await vi.waitFor(() => {
      expect(result.current.phase).toBe("completed");
    });

    // Reject the stale first — should be ignored
    rejectFirst(new Error("Stale error"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(result.current.error).toBeNull();
  });

  test("log accumulation: onLog called multiple times → logs array grows", async () => {
    // Capture the onLog callback and resolve manually
    let capturedOnLog: ((msg: string) => void) | null = null;
    let resolvePromise: ((val: unknown) => void) | null = null;
    sprintTokenMock.mockImplementation((_addr: string, _force: boolean, onLog: (msg: string) => void) => {
      capturedOnLog = onLog;
      return new Promise((resolve) => {
        resolvePromise = resolve;
      });
    });

    const { Wrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useSprinterLifecycle(), { wrapper: Wrapper });

    result.current.runSprint("addr1", false);
    await vi.waitFor(() => expect(result.current.phase).toBe("extracting"));

    // Simulate log messages from the SSE stream
    capturedOnLog!("Fetching metadata");
    capturedOnLog!("Crawling website");

    await vi.waitFor(() => {
      expect(result.current.logs).toHaveLength(2);
    });
    expect(result.current.logs).toEqual(["Fetching metadata", "Crawling website"]);

    // Resolve so cleanup is clean
    resolvePromise!(mockSprintResult());
  });
});
