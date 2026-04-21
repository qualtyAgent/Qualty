// lint-staged.config.mjs — Monorepo-aware lint-staged configuration
//
// Uses wrapper scripts to run prettier from each package's directory.
// This ensures prettier-plugin-tailwindcss and other plugins resolve
// correctly from each package's node_modules.
//
// JSON is split by package: frontend + extension JSON run prettier from
// their own directory (so prettier-plugin-tailwindcss resolves), everything
// else uses the root.

const packagePrettier = (pkg) => (files) =>
  `cd ${pkg} && npx prettier --write ${files.map((f) => `"${f}"`).join(" ")}`;

export default {
  "backend/src/**/*.ts": "bash scripts/lint-backend.sh",
  "frontend/src/**/*.{ts,tsx}": "bash scripts/lint-frontend.sh",
  "extension/src/**/*.{ts,tsx}": "bash scripts/lint-extension.sh",
  "frontend/**/*.json": packagePrettier("frontend"),
  "extension/**/*.json": packagePrettier("extension"),
  "**/*.json": (files) => {
    const rest = files.filter((f) => !f.includes("/frontend/") && !f.includes("/extension/"));
    return rest.length ? `prettier --write ${rest.map((f) => `"${f}"`).join(" ")}` : "echo skipped";
  },
};
