// lint-staged.config.mjs — Monorepo-aware lint-staged configuration
//
// Uses wrapper scripts to run prettier from each package's directory.
// This ensures prettier-plugin-tailwindcss and other plugins resolve
// correctly from each package's node_modules.
//
// JSON is split by package: frontend JSON runs prettier from frontend/
// (so prettier-plugin-tailwindcss resolves), everything else uses the root.

export default {
  "backend/src/**/*.ts": "bash scripts/lint-backend.sh",
  "frontend/src/**/*.{ts,tsx}": "bash scripts/lint-frontend.sh",
  "frontend/**/*.json": (files) =>
    `cd frontend && npx prettier --write ${files.map((f) => `"${f}"`).join(" ")}`,
  "**/*.json": (files) => {
    const rest = files.filter((f) => !f.includes("/frontend/"));
    return rest.length ? `prettier --write ${rest.map((f) => `"${f}"`).join(" ")}` : "echo skipped";
  },
};
