#!/usr/bin/env bash
set -euo pipefail

# Generate .env from Doppler. Atomic write: download to .env.tmp, then mv into place.
# Run on the VPS after a secret changes in Doppler, then `docker compose up -d` to apply.

doppler secrets download --no-file --format env > .env.tmp
mv .env.tmp .env
echo "Synced .env from Doppler ($(grep -c '.' .env) vars)"
