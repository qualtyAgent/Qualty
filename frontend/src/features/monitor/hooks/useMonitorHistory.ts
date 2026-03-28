import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { fetchMonitoredTokensPaginated, type MonitoredTokensPaginatedResponse } from "../api";

interface UseMonitorHistoryParams {
  page: number;
  limit: number;
  status?: string;
  search?: string;
  sortBy?: string;
  sortOrder?: string;
}

/** TanStack Query wrapper for server-paginated monitor history. */
export const useMonitorHistory = (params: UseMonitorHistoryParams): UseQueryResult<MonitoredTokensPaginatedResponse> =>
  useQuery({
    queryKey: ["monitor-history", params],
    queryFn: () =>
      fetchMonitoredTokensPaginated(
        params.page,
        params.limit,
        params.status,
        params.search,
        params.sortBy,
        params.sortOrder,
      ),
  });
