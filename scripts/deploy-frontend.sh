#!/usr/bin/env bash
set -euo pipefail

# Build and push the frontend image only to GHCR.
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  --provenance=false \
  --sbom=false \
  --build-arg VITE_API_BASE_URL=/api/v1 \
  --build-arg VITE_COMING_SOON=false \
  -t ghcr.io/qualtyagent/larpscan/qualty-frontend:prod \
  -f frontend/Dockerfile frontend --push
