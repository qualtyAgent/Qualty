#!/usr/bin/env bash
set -euo pipefail

# Load VITE_* build-time vars from .env.production (single source of truth).
# shellcheck disable=SC1091
source frontend/.env.production

# Build and push the frontend image only to GHCR.
docker buildx build \
  --platform linux/amd64 \
  --provenance=false \
  --sbom=false \
  --build-arg VITE_API_BASE_URL="${VITE_API_BASE_URL:-/api/v1}" \
  --build-arg VITE_GOOGLE_SHEETS_WEBHOOK_URL="${VITE_GOOGLE_SHEETS_WEBHOOK_URL}" \
  -t ghcr.io/qualtyagent/larpscan/qualty-frontend:prod \
  -f frontend/Dockerfile frontend --push
