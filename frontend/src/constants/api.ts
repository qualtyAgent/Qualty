/**
 * Base URL for all API requests.
 *
 * - Development: points to the local backend (`http://localhost:3000/api/v1`).
 * - Production: relative path (`/api/v1`) since frontend and backend share the same domain.
 * - Override via the `VITE_API_BASE_URL` env var (baked in at build time by Vite).
 */
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api/v1";
