#!/bin/sh
# Local compose smoke test (KAN-54): sh deploy/compose-smoke.sh
set -eu

cd "$(dirname "$0")/.."
DB=${POSTGRES_DB:-trashcanned}
MON_PW=${MONITORIZACAO_DB_PASSWORD:-monitorizacao_svc}
URL=http://localhost:8080/api/v1

need() {
  command -v "$1" >/dev/null 2>&1 || { echo "Missing command: $1. Install it and try again." >&2; exit 1; }
}
fail() { echo "FAIL: $*" >&2; exit 1; }

count() {
  token=$(curl -fsS -X POST "$URL/exp/auth/login" \
    -H "Content-Type: application/json" \
    -d '{"email":"admin@trashcanned.pt","password":"trashcanned"}' |
    sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p')
  [ -n "$token" ] || fail "login did not return access_token"
  curl -fsS -H "Authorization: Bearer $token" "$URL/exp/contentores" |
    grep -o '"id":"Dumpster_' | wc -l | tr -d ' '
}

mon_psql() {
  docker compose exec -T -e PGPASSWORD="$MON_PW" postgres psql -h 127.0.0.1 -U monitorizacao_svc -d "$DB" -tAc "$1" 2>&1
}

need docker
need curl
docker info >/dev/null 2>&1 || fail "Docker is not running."

docker compose up -d --build
i=0
until curl -fsS -o /dev/null "$URL/health" 2>/dev/null; do
  i=$((i + 1))
  [ "$i" -lt 30 ] || fail "stack not healthy within 60s"
  sleep 2
done
echo "OK: stack up, health answers"

[ "$(count)" = 3 ] || fail "expected 3 contentores after first migrate"
echo "OK: 3 contentores via experience -> core"

out=$(mon_psql 'select 1 from core.contentores limit 1') && fail "monitorizacao_svc could read core.contentores"
case "$out" in *"permission denied"*) echo "OK: monitorizacao_svc denied on core.contentores" ;; *) fail "unexpected error: $out" ;; esac

[ "$(mon_psql 'select count(*) from monitorizacao.copia_contentores')" = 3 ] || fail "monitorizacao.copia_contentores should have 3 rows"
echo "OK: monitorizacao.copia_contentores has 3 rows"
mon_psql 'select count(*) from monitorizacao.leituras' >/dev/null || fail "monitorizacao_svc cannot read monitorizacao.leituras"
echo "OK: monitorizacao_svc reads monitorizacao.leituras"

docker compose run --rm migrate >/dev/null 2>&1 || fail "second migrate run failed"
[ "$(count)" = 3 ] || fail "expected 3 contentores after re-running migrate"
echo "OK: migrate is idempotent, still 3 contentores"
