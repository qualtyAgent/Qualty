import apiClient from "../../api/client";
import type { MonitorFeedToken, MonitorStatsPayload } from "./types";

/** Response from `GET /api/v1/monitor/tokens`. */
export interface MonitoredTokensPaginatedResponse {
  items: MonitorFeedToken[];
  total: number;
  page: number;
  limit: number;
}

/** Fetches paginated monitor tokens from the REST endpoint. */
export const fetchMonitoredTokensPaginated = async (
  page: number,
  limit: number,
  status?: string,
  search?: string,
  sortBy?: string,
  sortOrder?: string,
): Promise<MonitoredTokensPaginatedResponse> => {
  const params: Record<string, string> = { page: String(page), limit: String(limit) };
  if (status && status !== "all") params.status = status;
  if (search) params.search = search;
  if (sortBy) params.sortBy = sortBy;
  if (sortOrder) params.sortOrder = sortOrder;

  const { data } = await apiClient.get<MonitoredTokensPaginatedResponse>("/monitor/tokens", { params });
  return data;
};

/** Fetches monitor stats (all-time + today). */
export const fetchMonitorStats = async (): Promise<MonitorStatsPayload> => {
  const { data } = await apiClient.get<MonitorStatsPayload>("/monitor/stats");
  return data;
};

/** Retries a failed token by re-running the full verification pipeline. */
export const retryFailedToken = async (address: string): Promise<void> => {
  await apiClient.post(`/monitor/tokens/${address}/retry`);
};
