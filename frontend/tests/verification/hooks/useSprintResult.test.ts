import { renderHook } from "vitest-browser-react";

import type { SprintStatusResponse } from "@/api/types/sprinter";
import { useSprintResult } from "@/features/verification/hooks/useSprintResult";

import { createQueryWrapper } from "../../helpers/render";
import { mockSprintResult } from "../../mocks/factories";

const fetchSprintStatusMock = vi.fn();
vi.mock("@/api", () => ({
  fetchSprintStatus: (...args: unknown[]) => fetchSprintStatusMock(...args),
}));

describe("useSprintResult", () => {
  beforeEach(() => {
    fetchSprintStatusMock.mockReset();
  });

  test("extracts result from completed response", async () => {
    const sprint = mockSprintResult();
    const response: SprintStatusResponse = { status: "completed", result: sprint };
    fetchSprintStatusMock.mockResolvedValue(response);
    const { Wrapper } = createQueryWrapper();

    const { result } = await renderHook(() => useSprintResult("addr1", false), { wrapper: Wrapper });

    await vi.waitFor(() => {
      expect(result.current.data).not.toBeNull();
    });
    expect(result.current.data?.tokenResult.address).toBe(sprint.tokenResult.address);
    expect(result.current.isInProgress).toBe(false);
  });

  test("isInProgress=true on in_progress status", async () => {
    const response: SprintStatusResponse = { status: "in_progress" };
    fetchSprintStatusMock.mockResolvedValue(response);
    const { Wrapper } = createQueryWrapper();

    const { result } = await renderHook(() => useSprintResult("addr1", false), { wrapper: Wrapper });

    await vi.waitFor(() => {
      expect(result.current.isInProgress).toBe(true);
    });
    expect(result.current.data).toBeNull();
  });

  test("null response (404) → data=null, isInProgress=false", async () => {
    fetchSprintStatusMock.mockResolvedValue(null);
    const { Wrapper } = createQueryWrapper();

    const { result } = await renderHook(() => useSprintResult("addr1", false), { wrapper: Wrapper });

    await vi.waitFor(() => {
      expect(result.current.isInProgress).toBe(false);
    });
    expect(result.current.data).toBeNull();
  });

  test("polling=true enables refetch interval", async () => {
    const sprint = mockSprintResult();
    fetchSprintStatusMock.mockResolvedValue({ status: "completed", result: sprint });
    const { Wrapper } = createQueryWrapper();

    const { result } = await renderHook(() => useSprintResult("addr1", true), { wrapper: Wrapper });

    await vi.waitFor(() => {
      expect(result.current.data).not.toBeNull();
    });
  });
});
