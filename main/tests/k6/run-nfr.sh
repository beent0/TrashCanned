#!/bin/sh
# KAN-62: Full NFR verification against docker-compose (50 readings/s for 5 min, 2 monitorizacao replicas, k6 API load).
# Usage (from main/): sh tests/k6/run-nfr.sh
set -eu

cd "$(dirname "$0")/../.."

BASE_URL=${BASE_URL:-http://localhost:8080}
DURATION=${DURATION:-5m}
DURATION_S=${DURATION_S:-300}

need() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Missing command: $1" >&2
    exit 1
  }
}

need docker
need k6
need node

echo "=== 1. Starting stack with 2 monitorizacao replicas (NFR-09) ==="
docker compose up -d --scale monitorizacao=2

echo "=== 2. Waiting for experience health ==="
i=0
until curl -fsS -o /dev/null "$BASE_URL/api/v1/health" 2>/dev/null; do
  i=$((i + 1))
  [ "$i" -lt 30 ] || { echo "Stack not healthy within 60s" >&2; exit 1; }
  sleep 2
done

echo "=== 3. Starting simulator at 50 readings/s (INTERVAL_MS=60, 3 sensors) ==="
INTERVAL_MS=60 docker compose up -d simulator

echo "=== 4. Running Mosquitto \$SYS/broker/store/messages/count watcher + k6 API load ($DURATION) ==="
MQTT_URL=mqtt://127.0.0.1:1883 \
MQTT_ADMIN_PASSWORD=${MQTT_ADMIN_PASSWORD:-trashcanned-dev-admin} \
DURATION_S="$DURATION_S" \
  node tests/k6/verify-nfr09.mjs --watch &
WATCH_PID=$!

BASE_URL="$BASE_URL" K6_DURATION="$DURATION" K6_RATE=20 \
  k6 run tests/k6/api-load.js

BASE_URL="$BASE_URL" K6_DURATION=30s \
  k6 run tests/k6/alert-latency.js

wait "$WATCH_PID"

echo "=== 5. Restoring default simulator interval ==="
docker compose up -d simulator
echo "OK: KAN-62 NFR suite completed."
