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
    echo "Langfuse:   http://localhost:9092"
    exec ssh -N -L 9092:localhost:9092 "$VPS"
    ;;
  grafana)
    echo "Grafana:    http://localhost:9091"
    echo "Prometheus: http://localhost:9090"
    exec ssh -N -L 9091:localhost:9091 -L 9090:localhost:9090 "$VPS"
    ;;
  all)
    echo "Langfuse:   http://localhost:9092"
    echo "Grafana:    http://localhost:9091"
    echo "Prometheus: http://localhost:9090"
    echo "Loki:       http://localhost:9093"
    exec ssh -N -L 9092:localhost:9092 -L 9091:localhost:9091 -L 9090:localhost:9090 -L 9093:localhost:9093 "$VPS"
    ;;
  *)
    echo "Usage: $0 [all|langfuse|grafana]"
    exit 1
    ;;
esac
