#!/bin/sh
# Kubernetes smoke test for kind / CI (KAN-76):
# Applies deploy/overlays/local with locally built ci-smoke images, waits until all workloads are ready,
# checks GET /api/v1/health on experience, and confirms a simulator reading reaches PostgreSQL.
set -eu

DIR=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$DIR/../.." && pwd)
TAG=${IMAGE_TAG:-ci-smoke}
NS=trashcanned

need() {
  command -v "$1" >/dev/null 2>&1 || { echo "Missing command: $1" >&2; exit 1; }
}

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

need kubectl
need curl
need node
[ -d "$ROOT/main/simulator/node_modules/mqtt" ] || fail "run npm ci in main/simulator first"

PIDS=""
cleanup() {
  for pid in $PIDS; do
    kill "$pid" >/dev/null 2>&1 || true
  done
}
trap cleanup EXIT

# Rewrite :latest app images to the freshly built local tag and use IfNotPresent so kind never pulls from GHCR.
kubectl kustomize "$DIR/overlays/local" |
  node -e '
    const fs = require("fs");
    const tag = process.argv[1];
    let text = fs.readFileSync(0, "utf8");
    text = text.replace(
      /(ghcr\.io\/beent0\/trashcanned-(?:core|monitorizacao|experience|migrate)):latest/g,
      `$1:${tag}`,
    );
    text = text.replace(/imagePullPolicy:\s*Always/g, "imagePullPolicy: IfNotPresent");
    process.stdout.write(text);
  ' "$TAG" |
  kubectl apply -f -

kubectl -n "$NS" wait --for=condition=complete job/migrate job/mosquitto-init --timeout=300s
for w in $(kubectl -n "$NS" get statefulset,deployment -o name); do
  kubectl -n "$NS" rollout status "$w" --timeout=300s
done

# Verify experience health endpoint over Service port-forward.
kubectl -n "$NS" port-forward svc/experience 18080:3000 >/tmp/pf-experience.log 2>&1 &
PIDS="$PIDS $!"

i=0
until curl -fsS "http://127.0.0.1:18080/api/v1/health" | grep -q '"status":"ok"'; do
  i=$((i + 1))
  [ "$i" -lt 30 ] || fail "experience /api/v1/health did not respond"
  sleep 1
done
echo "OK: experience /api/v1/health returned 200"

# Forward Mosquitto TLS 8883 and run the simulator until at least one reading is persisted in PostgreSQL.
kubectl -n "$NS" port-forward svc/mosquitto 18883:8883 >/tmp/pf-mosquitto.log 2>&1 &
PIDS="$PIDS $!"

j=0
until node -e "const net=require('net');const s=net.connect(18883,'127.0.0.1',()=>{s.end();process.exit(0)});s.on('error',()=>process.exit(1));" 2>/dev/null; do
  j=$((j + 1))
  [ "$j" -lt 20 ] || fail "mosquitto port-forward 18883 did not open"
  sleep 1
done

before=$(kubectl -n "$NS" exec statefulset/postgres -- psql -U trashcanned -d trashcanned -tAc "SELECT COUNT(*) FROM monitorizacao.leituras;" | tr -d '[:space:]')

MQTT_URL="mqtts://localhost:18883" \
MQTT_CA="$DIR/overlays/local/tls/ca.crt" \
SENSORS=3 \
SENSOR_PASSWORD="trashcanned-dev-sensor" \
OBSERVER_USERNAME="sim-observador" \
OBSERVER_PASSWORD="trashcanned-dev-observador" \
INTERVAL_MS=500 \
  node "$ROOT/main/simulator/index.js" >/tmp/simulator-smoke.log 2>&1 &
PIDS="$PIDS $!"

k=0
after=$before
while [ "$after" -le "$before" ]; do
  k=$((k + 1))
  [ "$k" -lt 45 ] || {
    cat /tmp/simulator-smoke.log >&2 || true
    fail "simulator reading did not reach monitorizacao.leituras within 45 s"
  }
  sleep 1
  after=$(kubectl -n "$NS" exec statefulset/postgres -- psql -U trashcanned -d trashcanned -tAc "SELECT COUNT(*) FROM monitorizacao.leituras;" | tr -d '[:space:]')
done

echo "OK: simulator reading stored in monitorizacao.leituras ($before -> $after)"
