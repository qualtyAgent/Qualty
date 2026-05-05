#!/usr/bin/env bash
# Opens an SSH tunnel from localhost:$PORT (default 5435) to the
# prod Postgres on my-vps, so safe-psql (and any psql client) can
# reach it as host=localhost port=5435.
#
# Usage:
#   npm run tunnel:db          # start tunnel
#   npm run tunnel:db -- stop  # stop tunnel
#
# Prerequisite: my-vps SSH alias configured per docs/ssh-setup.md.
set -euo pipefail

PORT=${PORT:-5435}
REMOTE=${REMOTE:-my-vps}

case "${1:-start}" in
  start)
    if lsof -iTCP:$PORT -sTCP:LISTEN -t >/dev/null 2>&1; then
      echo "Tunnel on port $PORT already running"
      exit 0
    fi
    echo "Opening tunnel localhost:$PORT → $REMOTE:localhost:5432 ..."
    ssh -N -L "$PORT:localhost:5432" -f \
      -o ServerAliveInterval=60 \
      -o ServerAliveCountMax=3 \
      "$REMOTE"
    echo "Tunnel up. Try: safe-psql larpscan-prod -c \"SELECT 1\""
    ;;
  stop)
    pid=$(lsof -iTCP:$PORT -sTCP:LISTEN -t 2>/dev/null || true)
    if [[ -z "$pid" ]]; then
      echo "No tunnel on port $PORT"
      exit 0
    fi
    kill "$pid" && echo "Stopped tunnel (pid $pid)"
    ;;
  *)
    echo "usage: $0 [start|stop]" >&2
    exit 1
    ;;
esac
