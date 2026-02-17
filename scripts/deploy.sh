#!/usr/bin/env bash
set -euo pipefail

# Build and push the backend image to GHCR for linux/amd64 + linux/arm64
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  --provenance=false \
  --sbom=false \
  -t ghcr.io/qualtyagent/larpscan/qualty-backend:latest \
  -f backend/Dockerfile backend --push
