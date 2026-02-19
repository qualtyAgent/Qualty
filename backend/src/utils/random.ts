// ============================================
// random.ts — Random value generation utilities
// ============================================

// Generate a short random hex string (8 characters).
// Used for run tracking IDs and log correlation — NOT for DB primary keys.
// DB primary keys use auto-generated UUIDs via PostgreSQL.
export const randomId = (): string => Math.random().toString(16).slice(2, 10);
