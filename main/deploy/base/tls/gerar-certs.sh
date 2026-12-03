#!/bin/sh
# Regenerates the dev-only TLS material for the Mosquitto 8883 listener (KAN-56).
# shortcut: dev-only CA and server key are committed so the stack works right after clone;
# the homelab overlay (KAN-75) replaces the mosquitto-tls Secret with a real certificate.
# Runs openssl inside Docker so it works the same on Windows, Mac and Linux:  sh gerar-certs.sh
set -eu
cd "$(dirname "$0")"

MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W 2>/dev/null || pwd):/tls" -w /tls alpine:3 sh -c '
  set -eu
  apk add --no-cache -q openssl
  dias=3650
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days $dias \
    -subj "/CN=TrashCanned dev CA" -keyout /tmp/ca.key -out ca.crt
  openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes \
    -subj "/CN=mosquitto" -keyout server.key -out /tmp/server.csr
  printf "subjectAltName=DNS:localhost,DNS:mosquitto,DNS:mosquitto.trashcanned.svc.cluster.local,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n" > /tmp/ext
  openssl x509 -req -in /tmp/server.csr -CA ca.crt -CAkey /tmp/ca.key -CAcreateserial -CAserial /tmp/ca.srl \
    -days $dias -extfile /tmp/ext -out server.crt
  chmod 644 ca.crt server.crt server.key
'
echo "ca.crt, server.crt e server.key gerados em $(pwd)"
