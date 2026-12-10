#!/bin/sh
# Kubernetes smoke test for kind / CI (KAN-76):
# Applies deploy/overlays/local with locally built ci-smoke images, waits until all workloads are ready,
# checks GET /api/v1/health/ready on every backend service, and confirms a simulator reading reaches PostgreSQL.
# Then (KAN-74): Postgres goes away and comes back without the services restarting, and a rollout of
# experience under a request loop answers every request.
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

# Requests go from inside the cluster with node (in every app image): a port-forward to a Service is pinned
# to one pod, so it would break when that pod is replaced. agent:false opens a new connection per request.
http_status() { # <deployment to run from> <url>
  kubectl -n "$NS" exec "deploy/$1" -- node -e '
    require("http")
      .get(process.argv[1], { agent: false }, (r) => { console.log(r.statusCode); r.resume(); })
      .on("error", () => console.log(0));
  ' "$2"
}

# Readiness (KAN-74): each service answers 200 on its own /health/ready.
for svc in core monitorizacao experience; do
  status=$(http_status "$svc" "http://127.0.0.1:3000/api/v1/health/ready")
  [ "$status" = "200" ] || fail "$svc /api/v1/health/ready answered $status"
  echo "OK: $svc /api/v1/health/ready returned 200"
done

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

# Start in any order (KAN-74): without Postgres core and monitorizacao go unready instead of restarting,
# and turn ready again once it is back. Scaled to 0 rather than deleted: a deleted pod can be back before
# the readiness probe has failed three times, and the unready state would not be seen.
# One "<pod> <restarts>" line per pod: a pod replaced rather than restarted changes the list too.
pods_and_restarts() {
  kubectl -n "$NS" get pods -l 'app in (core,monitorizacao)' \
    -o jsonpath='{range .items[*]}{.metadata.name}{" "}{range .status.containerStatuses[*]}{.restartCount}{end}{"\n"}{end}' |
    sort
}
pods_before=$(pods_and_restarts)

kubectl -n "$NS" scale statefulset/postgres --replicas=0
for app in core monitorizacao; do
  kubectl -n "$NS" wait --for=condition=Ready=false pod -l "app=$app" --timeout=120s ||
    fail "$app did not turn unready without Postgres"
done
echo "OK: core and monitorizacao unready without Postgres"

kubectl -n "$NS" scale statefulset/postgres --replicas=1
kubectl -n "$NS" rollout status statefulset/postgres --timeout=300s
for app in core monitorizacao; do
  kubectl -n "$NS" wait --for=condition=Ready pod -l "app=$app" --timeout=180s ||
    fail "$app did not turn ready again after Postgres came back"
done
pods_after=$(pods_and_restarts)
[ "$pods_after" = "$pods_before" ] || {
  printf 'before:\n%s\nafter:\n%s\n' "$pods_before" "$pods_after" >&2
  fail "core/monitorizacao pods restarted or were replaced while Postgres was away"
}
echo "OK: core and monitorizacao ready again, same pods, no restarts"

# Graceful shutdown (KAN-74): a request loop on experience through its Service while the deployment rolls;
# every request must answer 2xx. The loop runs from core, which is not restarted.
old_pods=$(kubectl -n "$NS" get pods -l app=experience -o name)
kubectl -n "$NS" exec deploy/core -- node -e '
  const http = require("http");
  const end = Date.now() + 90000;
  let ok = 0, failed = 0;
  (function next() {
    if (Date.now() > end) { console.log(`ok=${ok} failed=${failed}`); return; }
    http.get("http://experience:3000/api/v1/health/live", { agent: false }, (r) => {
      r.statusCode >= 200 && r.statusCode < 300 ? ok++ : (failed++, console.error(`status ${r.statusCode}`));
      r.resume();
      setTimeout(next, 50);
    }).on("error", (e) => { failed++; console.error(`error ${e.code || e.message}`); setTimeout(next, 50); });
  })();
' >/tmp/rollout-loop.log 2>&1 &
loop_pid=$!
PIDS="$PIDS $loop_pid"
sleep 3

kubectl -n "$NS" rollout restart deploy/experience
kubectl -n "$NS" rollout status deploy/experience --timeout=180s
for pod in $old_pods; do
  kubectl -n "$NS" wait --for=delete "$pod" --timeout=120s
done
kill -0 "$loop_pid" 2>/dev/null || {
  cat /tmp/rollout-loop.log >&2
  fail "request loop ended before the old experience pod was gone; lengthen its window"
}

wait "$loop_pid" || { cat /tmp/rollout-loop.log >&2; fail "request loop crashed"; }
summary=$(tail -n 1 /tmp/rollout-loop.log)
case "$summary" in
  ok=*" failed=0") [ "${summary#ok=}" != "0 failed=0" ] || fail "request loop sent no requests" ;;
  *) cat /tmp/rollout-loop.log >&2; fail "requests failed during the experience rollout: $summary" ;;
esac
echo "OK: experience rollout answered every request ($summary)"
