#!/usr/bin/env bash
set -euo pipefail

# Build and push both backend + frontend images to GHCR.
# Watchtower on the VPS picks up new images within 30 seconds.

REGISTRY="ghcr.io/qualtyagent/larpscan"

echo "=== Building and pushing backend image ==="
docker buildx build \
  --platform linux/amd64 \
  --provenance=false \
  --sbom=false \
  -t "${REGISTRY}/qualty-backend:prod" \
  -f backend/Dockerfile backend --push

# Load VITE_* build-time vars from .env.production (single source of truth).
# shellcheck disable=SC1091
source frontend/.env.production

echo "=== Building and pushing frontend image ==="
docker buildx build \
  --platform linux/amd64 \
  --provenance=false \
  --sbom=false \
  --build-arg VITE_API_BASE_URL="${VITE_API_BASE_URL:-/api/v1}" \
  --build-arg VITE_GOOGLE_SHEETS_WEBHOOK_URL="${VITE_GOOGLE_SHEETS_WEBHOOK_URL}" \
  -t "${REGISTRY}/qualty-frontend:prod" \
  -f frontend/Dockerfile frontend --push

echo "=== Done — Watchtower will pick up both images within 30 seconds ==="
