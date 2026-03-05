// lint-staged.config.mjs — Monorepo-aware lint-staged configuration
//
// Uses wrapper scripts to run prettier from each package's directory.
// This ensures prettier-plugin-tailwindcss and other plugins resolve
// correctly from each package's node_modules.

export default {
  "backend/src/**/*.ts": "bash scripts/lint-backend.sh",
  "frontend/src/**/*.{ts,tsx}": "bash scripts/lint-frontend.sh",
  "**/*.json": "prettier --write",
};
