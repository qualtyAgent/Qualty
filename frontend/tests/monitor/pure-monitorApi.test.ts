import { fetchMonitoredTokensPaginated, fetchMonitorStats, retryFailedToken } from "@/features/monitor/api";

import { mockMonitorStatsPayload, mockMonitorTokensResponse } from "../mocks/factories";

const mockGet = vi.fn();
const mockPost = vi.fn();

vi.mock("@/api/client", () => ({
  default: {
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
  },
}));

describe("monitor api", () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockPost.mockReset();
  });

  describe("fetchMonitoredTokensPaginated", () => {
    test("calls /monitor/tokens with page and limit params", async () => {
      const response = mockMonitorTokensResponse();
      mockGet.mockResolvedValue({ data: response });

      const result = await fetchMonitoredTokensPaginated(0, 100);

      expect(mockGet).toHaveBeenCalledWith("/monitor/tokens", { params: { page: "0", limit: "100" } });
      expect(result).toEqual(response);
    });

    test("includes status param when not 'all'", async () => {
      mockGet.mockResolvedValue({ data: mockMonitorTokensResponse() });

      await fetchMonitoredTokensPaginated(0, 50, "monitoring");

      expect(mockGet).toHaveBeenCalledWith("/monitor/tokens", {
        params: { page: "0", limit: "50", status: "monitoring" },
      });
    });

    test("omits status param when 'all'", async () => {
      mockGet.mockResolvedValue({ data: mockMonitorTokensResponse() });

      await fetchMonitoredTokensPaginated(0, 50, "all");

      expect(mockGet).toHaveBeenCalledWith("/monitor/tokens", { params: { page: "0", limit: "50" } });
    });

    test("omits status param when undefined", async () => {
      mockGet.mockResolvedValue({ data: mockMonitorTokensResponse() });

      await fetchMonitoredTokensPaginated(1, 25);

      expect(mockGet).toHaveBeenCalledWith("/monitor/tokens", { params: { page: "1", limit: "25" } });
    });

    test("includes sort params when provided", async () => {
      mockGet.mockResolvedValue({ data: mockMonitorTokensResponse() });

      await fetchMonitoredTokensPaginated(0, 50, undefined, undefined, "detectedAt", "desc");

      expect(mockGet).toHaveBeenCalledWith("/monitor/tokens", {
        params: { page: "0", limit: "50", sortBy: "detectedAt", sortOrder: "desc" },
      });
    });
  });

  describe("fetchMonitorStats", () => {
    test("calls /monitor/stats and returns data", async () => {
      const stats = mockMonitorStatsPayload();
      mockGet.mockResolvedValue({ data: stats });

      const result = await fetchMonitorStats();

      expect(mockGet).toHaveBeenCalledWith("/monitor/stats");
      expect(result).toEqual(stats);
    });
  });

  describe("retryFailedToken", () => {
    test("calls POST /monitor/tokens/:address/retry", async () => {
      mockPost.mockResolvedValue({});

      await retryFailedToken("TokenMint1");

      expect(mockPost).toHaveBeenCalledWith("/monitor/tokens/TokenMint1/retry");
    });
  });
});
