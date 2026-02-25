#!/usr/bin/env bash
# ============================================================
# test-queue.sh — Fires 5 concurrent verification requests
# to test the BullMQ queue with multiple tokens at once.
#
# Usage:
#   bash scripts/test-queue.sh              # default: http://localhost:3000
#   bash scripts/test-queue.sh https://qualty.io  # custom base URL
# ============================================================

BASE_URL="${1:-http://localhost:3000}"
API="${BASE_URL}/api/v1/verifications"

TOKENS=(
  "DNhQZ1CE9qZ2FNrVhsCXwQJ2vZG8ufZkcYakTS5Jpump"
  "HpkYrCAbbhJDFvfWftB4ufcymgVM3ijzEMv8Tr36pump"
  "73UMRVnMnVbWpduTjHdyZN1jBNEYupEXDwU5gxgApump"
  "6Ut9MfDtGkTswtVoeQe863A6YKVsSJLTCgjRxFhDpump"
  "vZYZmARPC2Rv37NEApqWNPkUw4MMpGtFxE1wCkxpump"
)

echo "Sending ${#TOKENS[@]} concurrent verification requests to ${API}"
echo "============================================================"

# Fire each request in the background. curl streams the SSE output
# and each line is prefixed with the short token address for readability.
PIDS=()
for TOKEN in "${TOKENS[@]}"; do
  SHORT="${TOKEN:0:6}…${TOKEN: -4}"
  (
    curl -s -N -X POST "${API}/${TOKEN}?force=true" 2>&1 | while IFS= read -r line; do
      echo "[${SHORT}] ${line}"
    done
  ) &
  PIDS+=($!)
  echo "  → Started ${SHORT} (PID $!)"
done

echo ""
echo "Waiting for all requests to finish..."
echo ""

# Wait for all background processes to complete
for PID in "${PIDS[@]}"; do
  wait "$PID"
done

echo ""
echo "============================================================"
echo "All done. Check http://localhost:5173/queue for job status."
