#!/usr/bin/env bash
set -euo pipefail

# Build and push the frontend image only to GHCR.
docker buildx build \
  --platform linux/amd64 \
  --provenance=false \
  --sbom=false \
  --build-arg VITE_API_BASE_URL=/api/v1 \
  --build-arg VITE_GOOGLE_SHEETS_WEBHOOK_URL=https://script.google.com/macros/s/***REMOVED***/exec \
  -t ghcr.io/qualtyagent/larpscan/qualty-frontend:prod \
  -f frontend/Dockerfile frontend --push
