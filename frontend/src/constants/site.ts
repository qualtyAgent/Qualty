// Set via VITE_COMING_SOON=true build arg in the deploy scripts.
// Defaults to false (full app) in local development.
// To launch the full app in production, remove the build arg from the deploy scripts.
export const isComingSoonMode = import.meta.env.VITE_COMING_SOON === "true";
