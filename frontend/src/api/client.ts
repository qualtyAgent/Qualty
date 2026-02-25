import axios, { type AxiosError } from "axios";

import { API_BASE_URL } from "../constants/api";

/**
 * Central axios client for all non-SSE API requests.
 *
 * SSE endpoints still use the fetch-based {@link sseRequest} helper because
 * axios doesn't support streaming ReadableStream responses. Everything else
 * (JSON polling, queue status, etc.) goes through this client.
 *
 * Interceptors handle error normalization globally so individual callers
 * don't need to parse error shapes. Auth headers can be added here later.
 */
const apiClient = axios.create({
  baseURL: API_BASE_URL,
});

/**
 * Response interceptor — normalizes error responses into plain Error objects
 * with human-readable messages. Callers get a clean `throw new Error(message)`
 * regardless of the backend's error shape.
 */
apiClient.interceptors.response.use(
  // 2xx responses pass through unchanged
  (response) => response,

  // Error responses get normalized
  (error: AxiosError) => {
    if (error.response?.data) {
      const data = error.response.data as Record<string, unknown>;

      // NestJS HttpException returns { message: string } or { message: string[] }
      if (typeof data.message === "string") {
        throw new Error(data.message);
      }

      // NestJS validation pipe returns { message: string[] } for DTO errors
      if (Array.isArray(data.message)) {
        throw new Error(data.message.join("; "));
      }

      // Generic error shape with 'error' field
      if (typeof data.error === "string") {
        throw new Error(data.error);
      }
    }

    // Network errors or unexpected issues — reject with original error
    return Promise.reject(error);
  },
);

export default apiClient;
