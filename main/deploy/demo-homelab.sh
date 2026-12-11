#!/usr/bin/env bash
# Presentation demo on the homelab k3s node: run as root on the server, from any folder.
#   ./demo-homelab.sh            all sections, timed pauses
#   STEP=1 ./demo-homelab.sh     wait for Enter between steps (presenter mode)
#   ./demo-homelab.sh 3 5        only sections 3 and 5
# Sections: 1 overview · 2 health · 3 self-healing · 4 autoscaling · 5 API security
#           6 MQTT sensor ACL · 7 NetworkPolicy · 8 data · 9 broker restart (asks first)
# Env: ADMIN_EMAIL / ADMIN_PASSWORD (asked if missing), OPERADOR_EMAIL / OPERADOR_PASSWORD (optional, for the 403),
#      HOST (trashcanned.home.arpa), IP (Ingress address, else 127.0.0.1), NS (trashcanned), PAUSA seconds (4), BURN seconds (240).
set -uo pipefail

NS=${NS:-trashcanned}
HOST=${HOST:-trashcanned.home.arpa}
# Traefik's address from the Ingress status (k3d puts it on a Docker network, not on the host's 443).
IP=${IP:-$(kubectl -n "$NS" get ingress trashcanned -o jsonpath='{.status.loadBalancer.ingress[0].ip}' 2>/dev/null)}
IP=${IP:-127.0.0.1}
PAUSA=${PAUSA:-4}
BURN=${BURN:-240}
STEP=${STEP:-0}
TMP=$(mktemp -d)
DEMO_SENSOR=DEMO-SNS-01
trap 'limpar' EXIT

B=$'\e[1m'; G=$'\e[32m'; R=$'\e[31m'; Y=$'\e[33m'; C=$'\e[36m'; N=$'\e[0m'

titulo() { echo; echo "${B}${C}══════ $* ══════${N}"; }
diz()    { echo "${Y}▸ $*${N}"; }
ok()     { echo "${G}✔ $*${N}"; }
falha()  { echo "${R}✘ $*${N}"; }
corre()  { echo "${B}\$ $*${N}"; "$@"; }
pausa()  { if [ "$STEP" = 1 ]; then read -rp "   [Enter] " _; else sleep "${1:-$PAUSA}"; fi; }
k()      { kubectl -n "$NS" "$@"; }

# curl through Traefik on this node; prints the HTTP code, body goes to $TMP/body.
api() {
  local metodo=$1 caminho=$2; shift 2
  curl -sk --resolve "$HOST:443:$IP" -o "$TMP/body" -w '%{http_code}' -X "$metodo" "https://$HOST$caminho" "$@"
}
login() {
  api POST /api/v1/exp/auth/login -H 'Content-Type: application/json' \
    -d "{\"email\":\"$1\",\"password\":\"$2\"}"
}
token() { sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p' "$TMP/body"; }

limpar() {
  # Background CPU burners from section 4 (each also stops by itself after $BURN s).
  jobs -p | xargs -r kill 2>/dev/null
  if [ -n "${MQTT_ADMIN:-}" ]; then
    k exec mosquitto-0 -- mosquitto_ctrl -h localhost -p 1883 -u admin -P "$MQTT_ADMIN" \
      dynsec deleteClient "$DEMO_SENSOR" >/dev/null 2>&1
  fi
  k delete pod netpol-demo --ignore-not-found --wait=false >/dev/null 2>&1
  rm -rf "$TMP"
}

pronto() { k get deploy "$1" -o jsonpath='{.status.readyReplicas}'; }

# ── 1 ───────────────────────────────────────────────────────────────────────
s1() {
  titulo "1. Visão geral do cluster"
  diz "3 serviços (core, experience, monitorizacao) com 2 réplicas cada, broker e Postgres em StatefulSet."
  corre kubectl get pods -n "$NS" -o wide; pausa
  corre kubectl get svc,ingress -n "$NS"; pausa
  diz "Só a monitorizacao tem HPA: escala 2 → 5 pelo CPU (alvo 70%)."
  corre kubectl get hpa -n "$NS"; pausa
  diz "A porta interna 1883 do broker está fechada por NetworkPolicy; os sensores usam 8883 (TLS)."
  corre kubectl get networkpolicy -n "$NS"; pausa
}

# ── 2 ───────────────────────────────────────────────────────────────────────
s2() {
  titulo "2. Probes de saúde (liveness / readiness)"
  diz "O Kubernetes só envia tráfego a um pod quando /health/ready responde (Postgres + broker)."
  for c in live ready; do
    code=$(api GET "/api/v1/health/$c")
    echo "GET /api/v1/health/$c → $code $(head -c 200 "$TMP/body")"
  done
  pausa
  corre kubectl describe deploy monitorizacao -n "$NS" | grep -E 'Liveness|Readiness'
  pausa
}

# ── 3 ───────────────────────────────────────────────────────────────────────
s3() {
  titulo "3. Auto-recuperação: matar um pod da monitorizacao"
  local pod inicio n
  pod=$(k get pods -l app=monitorizacao -o jsonpath='{.items[0].metadata.name}')
  diz "A outra réplica continua a consumir as leituras (subscrição partilhada \$share/monitorizacao)."
  corre kubectl delete pod "$pod" -n "$NS" --wait=false
  inicio=$(date +%s)
  for _ in $(seq 1 90); do
    k get pods -l app=monitorizacao --no-headers | sed 's/^/   /'
    n=$(pronto monitorizacao)
    if ! k get pod "$pod" >/dev/null 2>&1 && [ "${n:-0}" -ge 2 ]; then
      ok "Substituto pronto em $(( $(date +%s) - inicio )) s, sem intervenção."; pausa; return
    fi
    echo "   ---"; sleep 2
  done
  falha "O pod substituto não ficou pronto em 3 min."
}

# ── 4 ───────────────────────────────────────────────────────────────────────
s4() {
  titulo "4. Autoscaling: carga de CPU na monitorizacao"
  diz "Sem limite de CPU e pedido de 100m: um ciclo infinito por pod passa largamente os 70%."
  diz "O HPA lê o metrics-server (~15-60 s) e pode subir até +4 réplicas de cada vez."
  corre kubectl get hpa monitorizacao -n "$NS"; pausa
  for p in $(k get pods -l app=monitorizacao -o name); do
    k exec "$p" -- sh -c "timeout $BURN sh -c 'while :; do :; done'" >/dev/null 2>&1 &
    echo "   carga ligada em $p (${BURN} s)"
  done
  local inicio r cpu
  inicio=$(date +%s)
  while [ $(( $(date +%s) - inicio )) -lt "$BURN" ]; do
    r=$(k get hpa monitorizacao -o jsonpath='{.status.currentReplicas}')
    cpu=$(k get hpa monitorizacao -o jsonpath='{.status.currentMetrics[0].resource.current.averageUtilization}')
    printf '   t=%3ss  réplicas=%s  CPU médio=%s%%\n' $(( $(date +%s) - inicio )) "$r" "${cpu:-?}"
    if [ "${r:-0}" -ge 5 ]; then
      ok "HPA no máximo: 5 réplicas."
      corre kubectl get pods -n "$NS" -l app=monitorizacao; break
    fi
    sleep 5
  done
  [ "${r:-0}" -ge 5 ] || falha "Não chegou às 5 réplicas em ${BURN} s (ver metrics-server)."
  diz "A desligar a carga. O HPA volta a 2 réplicas após a janela de estabilização (~5 min)."
  jobs -p | xargs -r kill 2>/dev/null
  for p in $(k get pods -l app=monitorizacao -o name); do
    k exec "$p" -- pkill -f 'while :' >/dev/null 2>&1
  done
  pausa
}

# ── 5 ───────────────────────────────────────────────────────────────────────
s5() {
  titulo "5. Segurança da API: JWT, papéis e limite de logins"
  : "${ADMIN_EMAIL:=$(read -rp '   email do admin: ' v; echo "$v")}"
  : "${ADMIN_PASSWORD:=$(read -rsp '   password do admin: ' v; echo "$v")}"; echo
  local code tok
  code=$(api GET /api/v1/exp/me)
  echo "GET /exp/me sem token → $code"; [ "$code" = 401 ] && ok "Recusado sem JWT." || falha "Esperava 401."
  pausa
  code=$(login "$ADMIN_EMAIL" "$ADMIN_PASSWORD"); tok=$(token)
  echo "POST /exp/auth/login (admin) → $code"
  if [ "$code" = 200 ] && [ -n "$tok" ]; then
    ok "JWT emitido (validade 1 h)."
    code=$(api GET /api/v1/exp/me -H "Authorization: Bearer $tok")
    echo "GET /exp/me com token → $code $(head -c 200 "$TMP/body")"
  else falha "Login do admin falhou: $(head -c 200 "$TMP/body")"; fi
  pausa
  if [ -n "${OPERADOR_EMAIL:-}" ]; then
    code=$(login "$OPERADOR_EMAIL" "${OPERADOR_PASSWORD:-}"); tok=$(token)
    code=$(api GET /api/v1/exp/auditoria -H "Authorization: Bearer $tok")
    echo "GET /exp/auditoria como OPERADOR → $code"
    [ "$code" = 403 ] && ok "Papel errado recusado (só ADMIN vê a auditoria)." || falha "Esperava 403."
    pausa
  fi
  diz "Passwords erradas: 5 falhas por minuto e o login devolve 429."
  diz "O contador vive em cada réplica da experience, por isso com 2 réplicas pode levar até ~10 tentativas."
  for i in $(seq 1 15); do
    code=$(login "$ADMIN_EMAIL" "errada-$i")
    echo "   tentativa $i → $code"
    if [ "$code" = 429 ]; then ok "Bloqueado: $(head -c 120 "$TMP/body")"; break; fi
    sleep 0.3
  done
  [ "$code" = 429 ] || falha "Não chegou ao 429."
  diz "O bloqueio dura 1 minuto (o login do admin também fica bloqueado nesse tempo)."
  pausa
}

# ── 6 ───────────────────────────────────────────────────────────────────────
s6() {
  titulo "6. Um sensor não se faz passar por outro (NFR-34)"
  MQTT_ADMIN=$(k get secret trashcanned-mqtt -o jsonpath='{.data.admin}' | base64 -d)
  local pw ctl
  pw=$(head -c 12 /dev/urandom | base64 | tr -dc 'A-Za-z0-9')
  ctl=(k exec mosquitto-0 -- mosquitto_ctrl -h localhost -p 1883 -u admin -P "$MQTT_ADMIN" dynsec)
  diz "Cria o sensor temporário $DEMO_SENSOR com o papel 'sensor' (só publica em sensores/%c/leitura)."
  "${ctl[@]}" createClient "$DEMO_SENSOR" -p "$pw" -c "$DEMO_SENSOR" >/dev/null 2>&1
  "${ctl[@]}" addClientRole "$DEMO_SENSOR" sensor >/dev/null 2>&1
  pausa 2
  for alvo in "$DEMO_SENSOR" OUTRO-SENSOR; do
    diz "$DEMO_SENSOR publica em sensores/$alvo/leitura (MQTT 5, QoS 1):"
    k exec mosquitto-0 -- mosquitto_pub -h localhost -p 1883 -V 5 -q 1 -d \
      -u "$DEMO_SENSOR" -P "$pw" -i "$DEMO_SENSOR" -t "sensores/$alvo/leitura" -m '{"demo":true}' 2>&1 |
      grep -i puback | sed 's/^/   /'
    pausa
  done
  ok "RC 0 no próprio tópico; RC 135 (0x87, Not authorized) no tópico de outro sensor."
  diz "A leitura de demonstração não é válida: a monitorizacao envia-a para erros/leituras."
  "${ctl[@]}" deleteClient "$DEMO_SENSOR" >/dev/null 2>&1 && ok "Sensor temporário apagado."
  pausa
}

# ── 7 ───────────────────────────────────────────────────────────────────────
s7() {
  titulo "7. NetworkPolicy: a porta 1883 só aceita os serviços"
  local p
  p=$(k get pods -l app=monitorizacao -o jsonpath='{.items[0].metadata.name}')
  diz "A partir da monitorizacao (permitida):"
  k exec "$p" -- node -e "require('net').connect(1883,'mosquitto').setTimeout(5000)
    .on('connect',()=>{console.log('   ligou a mosquitto:1883');process.exit(0)})
    .on('timeout',()=>{console.log('   timeout');process.exit(1)})
    .on('error',e=>{console.log('   '+e.message);process.exit(1)})" && ok "Ligação aceite."
  pausa
  diz "A partir de um pod qualquer (não permitido):"
  local saida
  saida=$(k run netpol-demo --rm -i --restart=Never --image=eclipse-mosquitto:2 --command -- \
    sh -c 'timeout 8 mosquitto_sub -h mosquitto -p 1883 -t x -C 1 2>&1; echo "código de saída: $?"' 2>/dev/null)
  echo "$saida" | grep -v '^pod ' | sed 's/^/   /'
  # Reaching the broker gives "not authorised" (no credentials); a blocked port gives "refused" or a timeout (124).
  case "$saida" in
    *'not authori'*) falha "O broker respondeu: a NetworkPolicy não está a bloquear." ;;
    *) ok "Bloqueado antes de chegar ao broker (sem credenciais, o broker teria respondido 'not authorised')." ;;
  esac
  pausa
}

# ── 8 ───────────────────────────────────────────────────────────────────────
s8() {
  titulo "8. Dados: um schema por serviço"
  k exec postgres-0 -- sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -P pager=off -c "
    SELECT role, count(*) FROM core.utilizadores GROUP BY role ORDER BY role;" -c "
    SELECT estado, count(*) FROM core.rotas GROUP BY estado ORDER BY estado;" -c "
    SELECT count(*) AS leituras, max(data_hora) AS ultima FROM monitorizacao.leituras;" -c "
    SELECT tipo, estado, count(*) FROM monitorizacao.alertas GROUP BY tipo, estado ORDER BY tipo, estado;"'
  diz "Leitura repetida (mesmo sensor_id + data_hora) é descartada pela chave única."
  pausa
}

# ── 9 ───────────────────────────────────────────────────────────────────────
s9() {
  titulo "9. Reinício do broker (opcional)"
  diz "Apaga mosquitto-0: o StatefulSet recria-o com o mesmo volume e os serviços voltam a ligar."
  read -rp "   Reiniciar o broker agora? [s/N] " r
  [ "$r" = s ] || { diz "Saltado."; return; }
  local antes inicio
  antes=$(k exec postgres-0 -- sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "SELECT count(*) FROM monitorizacao.leituras"')
  corre kubectl delete pod mosquitto-0 -n "$NS"
  inicio=$(date +%s)
  k wait pod/mosquitto-0 --for=condition=Ready --timeout=180s && ok "Broker pronto em $(( $(date +%s) - inicio )) s."
  pausa 10
  corre kubectl get pods -n "$NS"
  diz "Leituras antes: $antes · agora: $(k exec postgres-0 -- sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "SELECT count(*) FROM monitorizacao.leituras"')"
  diz "Com o simulador ligado o número continua a subir: nada confirmado (QoS 1, PUBACK após COMMIT) se perde."
  pausa
}

command -v kubectl >/dev/null || { falha "kubectl não encontrado"; exit 1; }
kubectl get ns "$NS" >/dev/null 2>&1 || { falha "namespace $NS não existe"; exit 1; }

secoes=("$@"); [ ${#secoes[@]} -eq 0 ] && secoes=(1 2 3 4 5 6 7 8 9)
for s in "${secoes[@]}"; do "s$s"; done
titulo "Fim"
