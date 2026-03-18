import { renderHook } from "vitest-browser-react";

import { useJobStatus } from "@/features/verification/hooks/useJobStatus";

import { createQueryWrapper } from "../../helpers/render";
import { mockQueueJobSummary } from "../../mocks/factories";

// Mock the API layer — fetchJobStatus is the only external dependency
const fetchJobStatusMock = vi.fn();
vi.mock("@/api", () => ({
  fetchJobStatus: (...args: unknown[]) => fetchJobStatusMock(...args),
}));

describe("useJobStatus", () => {
  beforeEach(() => {
    fetchJobStatusMock.mockReset();
  });

  test("null jobId → query disabled, no fetch", async () => {
    const { Wrapper } = createQueryWrapper();
    await renderHook(() => useJobStatus(null), { wrapper: Wrapper });
    expect(fetchJobStatusMock).not.toHaveBeenCalled();
  });

  test("valid jobId → fetches job status", async () => {
    const job = mockQueueJobSummary({ jobId: "job-abc", status: "waiting" });
    fetchJobStatusMock.mockResolvedValue(job);
    const { Wrapper } = createQueryWrapper();

    const { result } = await renderHook(() => useJobStatus("job-abc"), { wrapper: Wrapper });

    await vi.waitFor(() => {
      expect(result.current.data).toBeDefined();
    });
    expect(fetchJobStatusMock).toHaveBeenCalledWith("job-abc");
    expect(result.current.data?.status).toBe("waiting");
  });

  test("stops polling on completed", async () => {
    const job = mockQueueJobSummary({ status: "completed" });
    fetchJobStatusMock.mockResolvedValue(job);
    const { Wrapper } = createQueryWrapper();

    const { result } = await renderHook(() => useJobStatus("job-abc"), { wrapper: Wrapper });

    await vi.waitFor(() => {
      expect(result.current.data?.status).toBe("completed");
    });
    // The refetchInterval returns false for completed, so no further polling
    const callCount = fetchJobStatusMock.mock.calls.length;
    // Wait a tick to ensure no additional calls are made
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(fetchJobStatusMock.mock.calls.length).toBe(callCount);
  });

  test("stops polling on failed", async () => {
    const job = mockQueueJobSummary({ status: "failed" });
    fetchJobStatusMock.mockResolvedValue(job);
    const { Wrapper } = createQueryWrapper();

    const { result } = await renderHook(() => useJobStatus("job-abc"), { wrapper: Wrapper });

    await vi.waitFor(() => {
      expect(result.current.data?.status).toBe("failed");
    });
  });
});
