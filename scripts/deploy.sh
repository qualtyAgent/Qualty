#!/usr/bin/env bash
set -euo pipefail

# Build and push both backend + frontend images to GHCR.
# Watchtower on the VPS picks up new images within 30 seconds.

REGISTRY="ghcr.io/qualtyagent/larpscan"

echo "=== Building and pushing backend image ==="
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  --provenance=false \
  --sbom=false \
  -t "${REGISTRY}/qualty-backend:prod" \
  -f backend/Dockerfile backend --push

echo "=== Building and pushing frontend image ==="
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  --provenance=false \
  --sbom=false \
  --build-arg VITE_API_BASE_URL=/api/v1 \
  --build-arg VITE_COMING_SOON=false \
  -t "${REGISTRY}/qualty-frontend:prod" \
  -f frontend/Dockerfile frontend --push

echo "=== Done — Watchtower will pick up both images within 30 seconds ==="
