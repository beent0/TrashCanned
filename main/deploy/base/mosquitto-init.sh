#!/bin/sh
# Creates the dynamic-security roles and clients (KAN-56, decisions doc §1). Idempotent: run on every start.
# Runs in the eclipse-mosquitto image (mosquitto_ctrl) as a compose one-shot service or a Kubernetes Job.
# The admin client already exists: the plugin creates it on first boot from MOSQUITTO_DYNSEC_PASSWORD.
# mosquitto_ctrl exits 0 on errors, so every call's output is checked for "Error".
set -eu

: "${MQTT_HOST:=mosquitto}"
: "${MQTT_PORT:=1883}"
: "${MQTT_ADMIN_PASSWORD:?}"
: "${MQTT_SVC_CORE_PASSWORD:?}"
: "${MQTT_SVC_MONITORIZACAO_PASSWORD:?}"
: "${MQTT_SVC_EXPERIENCE_PASSWORD:?}"
: "${DYNSEC_DEV_SEED:=false}"

dynsec() {
  mosquitto_ctrl -h "$MQTT_HOST" -p "$MQTT_PORT" -u admin -P "$MQTT_ADMIN_PASSWORD" dynsec "$@" 2>&1 |
    grep -v -e 'Warning: You are running' -e 'visible on the network' -e '^$' || true
}

ctl() {
  saida=$(dynsec "$@")
  case "$saida" in
    *'already exists'*) ;;
    *Error*) echo "mosquitto-init: dynsec $1 $2: $saida" >&2; exit 1 ;;
  esac
}

# The broker may still be starting; listRoles fails until it accepts the admin login.
tentativas=0
until dynsec listRoles | grep -q super-admin; do
  tentativas=$((tentativas + 1))
  [ "$tentativas" -ge 60 ] && { echo "mosquitto-init: broker não respondeu em $MQTT_HOST:$MQTT_PORT" >&2; exit 1; }
  sleep 1
done

# role <name> then "<acltype> <topic>" pairs, all allow. The script is the source of truth for ACLs:
# any ACL on the role that is not listed here (e.g. after narrowing a role) is removed.
role() {
  nome=$1; shift
  ctl createRole "$nome"
  desejadas='|'
  while [ $# -gt 0 ]; do
    ctl addRoleACL "$nome" "$1" "$2" allow
    desejadas="$desejadas$1 $2|"
    shift 2
  done
  # getRole lists one ACL per line: "[ACLs:]  <acltype> : <allow|deny> : <topic> (priority: N)".
  dynsec getRole "$nome" |
    sed -n 's/^\(ACLs:\)\{0,1\} *\([A-Za-z]*\) *: [a-z]* : \(.*\) (priority: [-0-9]*)$/\2 \3/p' |
    while read -r tipo topico; do
      case "$desejadas" in
        *"|$tipo $topico|"*) ;;
        *) ctl removeRoleACL "$nome" "$tipo" "$topico" ;;
      esac
    done
}

# client <username> <password> <role> [clientid]: creates if missing, always resets the password from the env.
client() {
  if [ -n "${4:-}" ]; then ctl createClient "$1" -p "$2" -c "$4"; else ctl createClient "$1" -p "$2"; fi
  ctl setClientPassword "$1" "$2"
  # addClientRole fails with "Internal error" when the role is already attached.
  dynsec getClient "$1" | grep -q " $3 (priority" || ctl addClientRole "$1" "$3"
}

# Sensors are created with client id = username, so %c is the sensor's own id (NFR-34).
role sensor \
  publishClientSend 'sensores/%c/leitura'
role svc-core \
  publishClientSend eventos/contentor/atualizado \
  publishClientSend eventos/recolha/registada \
  publishClientSend 'eventos/rota/#' \
  publishClientSend eventos/utilizador/atualizado \
  publishClientSend '$CONTROL/dynamic-security/v1' \
  subscribePattern '$CONTROL/dynamic-security/v1/response'
# Mosquitto checks shared subscriptions against the full $share/<group>/ filter, so the group is part of the ACL.
role svc-monitorizacao \
  publishClientSend eventos/nivel/atualizado \
  publishClientSend 'eventos/alerta/#' \
  publishClientSend erros/leituras \
  subscribePattern '$share/monitorizacao/sensores/+/leitura' \
  subscribePattern '$share/monitorizacao/eventos/contentor/#' \
  subscribePattern '$share/monitorizacao/eventos/recolha/registada'
role svc-experience \
  subscribePattern eventos/recolha/registada \
  subscribePattern eventos/nivel/atualizado \
  subscribePattern 'eventos/alerta/#' \
  subscribePattern 'eventos/rota/#' \
  subscribePattern eventos/utilizador/atualizado

client svc-core "$MQTT_SVC_CORE_PASSWORD" svc-core
client svc-monitorizacao "$MQTT_SVC_MONITORIZACAO_PASSWORD" svc-monitorizacao
client svc-experience "$MQTT_SVC_EXPERIENCE_PASSWORD" svc-experience

# Dev and test only (KAN-48): simulated sensors and the observer that resets a sensor after a pickup.
case "$DYNSEC_DEV_SEED" in
  true | 1)
    : "${MQTT_SENSOR_PASSWORD:?}" "${MQTT_OBSERVER_PASSWORD:?}"
    role sim-observador subscribePattern eventos/recolha/registada
    client sim-observador "$MQTT_OBSERVER_PASSWORD" sim-observador
    for id in SNS-SIM-001 SNS-SIM-002 SNS-SIM-003; do client "$id" "$MQTT_SENSOR_PASSWORD" sensor "$id"; done
    ;;
esac

echo "mosquitto-init: papéis e clientes atualizados (dev seed: $DYNSEC_DEV_SEED)"