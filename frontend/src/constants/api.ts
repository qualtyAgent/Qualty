// Base URL for all API requests. Points directly to the backend server.
// Override via the VITE_API_BASE_URL env var for staging/production deployments.
// Production (GitHub Pages build): VITE_API_BASE_URL=https://api.qualty.io/api/v1
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api/v1";

// Log the API base URL so we can verify the correct env was baked in at build time
console.log("[API] Base URL:", API_BASE_URL);
