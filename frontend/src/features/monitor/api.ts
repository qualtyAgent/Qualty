import { API_BASE_URL } from "../../constants/api";
import type { MonitorFeedToken, MonitorStatsPayload } from "./types";

/** Response from `GET /api/v1/monitor/tokens`. */
export interface MonitorTokensResponse {
  items: MonitorFeedToken[];
  total: number;
  page: number;
  limit: number;
}

/** Fetches paginated monitor tokens from the REST endpoint. */
export const fetchMonitorTokens = async (
  page: number,
  limit: number,
  status?: string,
): Promise<MonitorTokensResponse> => {
  const params = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (status && status !== "all") params.set("status", status);

  const response = await fetch(`${API_BASE_URL}/monitor/tokens?${params}`);
  if (!response.ok) throw new Error(`Monitor API error: ${response.status}`);

  return response.json() as Promise<MonitorTokensResponse>;
};

/** Fetches monitor stats (all-time + today). */
export const fetchMonitorStats = async (): Promise<MonitorStatsPayload> => {
  const response = await fetch(`${API_BASE_URL}/monitor/stats`);
  if (!response.ok) throw new Error(`Monitor stats API error: ${response.status}`);
  return response.json() as Promise<MonitorStatsPayload>;
};
