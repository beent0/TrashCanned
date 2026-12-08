#!/bin/sh
# Local k3d cluster: sh deploy/local.sh up | down
set -eu

CLUSTER=trashcanned
PORT=8081
HTTPS_PORT=8443
MQTT_TLS_PORT=8883
HOST=trashcanned.localhost
DIR=$(cd "$(dirname "$0")" && pwd)

need() {
  command -v "$1" >/dev/null 2>&1 || { echo "Missing command: $1. Install it and try again." >&2; exit 1; }
}

# Always names the context, so the script never touches another cluster.
kube() {
  kubectl --context "k3d-$CLUSTER" -n trashcanned "$@"
}

up() {
  need kubectl
  need curl
  if k3d cluster get "$CLUSTER" >/dev/null 2>&1; then
    k3d cluster start "$CLUSTER"
    k3d kubeconfig merge "$CLUSTER" --kubeconfig-merge-default --kubeconfig-switch-context=false >/dev/null
  else
    k3d cluster create "$CLUSTER" \
      --port "127.0.0.1:$PORT:80@loadbalancer" \
      --port "127.0.0.1:$HTTPS_PORT:443@loadbalancer" \
      --port "127.0.0.1:$MQTT_TLS_PORT:30883@server:0" \
      --kubeconfig-switch-context=false
  fi
  # A finished Job could be removed by its TTL between apply and wait; delete it so apply always runs a new one.
  kube delete job migrate mosquitto-init --ignore-not-found
  kube apply -k "$DIR/overlays/local"
  kube wait --for=condition=complete job/migrate job/mosquitto-init --timeout=300s
  for w in $(kube get statefulset,deployment -o name); do
    kube rollout status "$w" --timeout=300s
  done
  # k3s installs Traefik in the background, so the Ingress can be ready after the pods.
  i=0
  until curl -kfsS -o /dev/null -H "Host: $HOST" "https://127.0.0.1:$HTTPS_PORT/api/v1/health" 2>/dev/null; do
    i=$((i + 1))
    [ "$i" -lt 60 ] || { echo "The Ingress did not answer within the expected time." >&2; exit 1; }
    sleep 2
  done
  echo "Ready: https://$HOST:$HTTPS_PORT (Mosquitto TLS: mqtts://localhost:$MQTT_TLS_PORT)"
}

down() {
  k3d cluster delete "$CLUSTER"
}

case "${1:-}" in
  up|down) ;;
  *) echo "Usage: sh $0 up|down" >&2; exit 2 ;;
esac
need docker
need k3d
docker info >/dev/null 2>&1 || { echo "Docker is not running." >&2; exit 1; }
"$1"
