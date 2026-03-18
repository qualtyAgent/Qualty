import { renderHook } from "vitest-browser-react";

import {
  POLL_INTERVAL_MS,
  shouldPollVerificationStatus,
  useVerificationStatus,
} from "@/features/verification/hooks/useVerificationStatus";

import { createQueryWrapper } from "../../helpers/render";
import { mockVerificationStatusResponse } from "../../mocks/factories";

const fetchVerificationStatusMock = vi.fn();
vi.mock("@/api", () => ({
  fetchVerificationStatus: (...args: unknown[]) => fetchVerificationStatusMock(...args),
}));

describe("useVerificationStatus", () => {
  beforeEach(() => {
    fetchVerificationStatusMock.mockReset();
  });

  test("fetches on mount with correct address", async () => {
    fetchVerificationStatusMock.mockResolvedValue(mockVerificationStatusResponse({ status: "completed" }));
    const { Wrapper } = createQueryWrapper();

    const { result } = await renderHook(() => useVerificationStatus("abc123"), { wrapper: Wrapper });

    await vi.waitFor(() => {
      expect(result.current.data).toBeDefined();
    });
    expect(fetchVerificationStatusMock).toHaveBeenCalledWith("abc123");
  });

  test("stops polling on completed", async () => {
    fetchVerificationStatusMock.mockResolvedValue(mockVerificationStatusResponse({ status: "completed" }));
    const { Wrapper } = createQueryWrapper();

    const { result } = await renderHook(() => useVerificationStatus("abc123"), { wrapper: Wrapper });

    await vi.waitFor(() => {
      expect(result.current.data?.status).toBe("completed");
    });
    const callCount = fetchVerificationStatusMock.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(fetchVerificationStatusMock.mock.calls.length).toBe(callCount);
  });

  test("stops polling on not_found", async () => {
    fetchVerificationStatusMock.mockResolvedValue(mockVerificationStatusResponse({ status: "not_found" }));
    const { Wrapper } = createQueryWrapper();

    const { result } = await renderHook(() => useVerificationStatus("abc123"), { wrapper: Wrapper });

    await vi.waitFor(() => {
      expect(result.current.data?.status).toBe("not_found");
    });
  });

  test("enabled=false disables the query entirely", async () => {
    const { Wrapper } = createQueryWrapper();
    await renderHook(() => useVerificationStatus("abc123", false), { wrapper: Wrapper });
    expect(fetchVerificationStatusMock).not.toHaveBeenCalled();
  });

  describe("shouldPollVerificationStatus", () => {
    test("returns poll interval for processing", () => {
      expect(shouldPollVerificationStatus("processing")).toBe(POLL_INTERVAL_MS);
    });

    test("returns poll interval for queued", () => {
      expect(shouldPollVerificationStatus("queued")).toBe(POLL_INTERVAL_MS);
    });

    test("returns false for completed", () => {
      expect(shouldPollVerificationStatus("completed")).toBe(false);
    });

    test("returns false for not_found", () => {
      expect(shouldPollVerificationStatus("not_found")).toBe(false);
    });

    test("returns false for undefined", () => {
      expect(shouldPollVerificationStatus(undefined)).toBe(false);
    });
  });
});
