#!/bin/sh
# Socket.IO gateway smoke test on local k3d (KAN-46): sh deploy/ws-smoke.sh
# Needs the cluster from `sh deploy/local.sh up` and `npm ci` in backend/ (for socket.io-client).
# URL_BASE overrides the Ingress address (default http://127.0.0.1:8081, the port local.sh maps).
# Scales experience to 2 replicas, checks that a reading and its alert reach every socket in < 5 s,
# and that both pods served sockets; experience goes back to its previous replica count at the end.
set -eu

CLUSTER=trashcanned
CONTEXTO=k3d-$CLUSTER
DIR=$(cd "$(dirname "$0")" && pwd)

need() {
  command -v "$1" >/dev/null 2>&1 || { echo "Missing command: $1. Install it and try again." >&2; exit 1; }
}
fail() { echo "FAIL: $*" >&2; exit 1; }

kube() {
  kubectl --context "$CONTEXTO" -n trashcanned "$@"
}

need kubectl
need node
[ -d "$DIR/../backend/node_modules/socket.io-client" ] || fail "run npm ci in backend/ first"
kube get deploy/experience >/dev/null 2>&1 || fail "no k3d cluster: run sh deploy/local.sh up"

antes=$(kube get deploy/experience -o 'jsonpath={.spec.replicas}')
trap 'kube scale deploy/experience --replicas="$antes" >/dev/null' EXIT
kube scale deploy/experience --replicas=2
kube rollout status deploy/experience --timeout=180s
inicio=$(date -u +%Y-%m-%dT%H:%M:%SZ)

secret() {
  kube get secret trashcanned-mqtt -o "jsonpath={.data.$1}" | base64 -d
}

URL_BASE=${URL_BASE:-http://127.0.0.1:8081} HOST=trashcanned.localhost CONTEXTO=$CONTEXTO \
  MQTT_SVC_CORE_PASSWORD=$(secret svc-core) MQTT_SENSOR_PASSWORD=$(secret sensor) \
  node "$DIR/ws-smoke.mjs"

for pod in $(kube get pods -l app=experience -o name); do
  kube logs "$pod" --since-time="$inicio" | grep -q '"evento":"socket_ligado"' ||
    fail "$pod did not serve any socket (the load balancer sent them all to the other pod)"
done
echo "OK: both experience pods served sockets"
