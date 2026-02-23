#!/usr/bin/env bash
set -euo pipefail

# Opens SSH tunnels to VPS observability services.
# All three UIs are bound to 127.0.0.1 on the VPS — this script
# forwards them to your local machine so you can open them in a browser.
#
# Usage:
#   npm run tunnel          # all three (Langfuse + Grafana + Prometheus)
#   npm run tunnel:langfuse # Langfuse only
#   npm run tunnel:grafana  # Grafana + Prometheus only

VPS="my-vps"

case "${1:-all}" in
  langfuse)
    echo "Langfuse:   http://localhost:3002"
    exec ssh -N -L 3002:localhost:3002 "$VPS"
    ;;
  grafana)
    echo "Grafana:    http://localhost:3001"
    echo "Prometheus: http://localhost:9090"
    exec ssh -N -L 3001:localhost:3001 -L 9090:localhost:9090 "$VPS"
    ;;
  all)
    echo "Langfuse:   http://localhost:3002"
    echo "Grafana:    http://localhost:3001"
    echo "Prometheus: http://localhost:9090"
    exec ssh -N -L 3002:localhost:3002 -L 3001:localhost:3001 -L 9090:localhost:9090 "$VPS"
    ;;
  *)
    echo "Usage: $0 [all|langfuse|grafana]"
    exit 1
    ;;
esac
