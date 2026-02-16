import { API_BASE_URL } from "../../constants/api";
import type { CheckResult } from "../types";
import { sseRequest } from "../sse";

export const checkToken = async (address: string, onLog?: (message: string) => void): Promise<CheckResult> => {
  const result = await sseRequest<CheckResult>(
    `${API_BASE_URL}/tokens/${encodeURIComponent(address)}/check`,
    {},
    { onLog },
  );

  if (result.error && !result.token) {
    throw new Error(result.error);
  }

  return result;
};
