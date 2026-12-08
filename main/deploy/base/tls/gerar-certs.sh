#!/bin/sh
# Regenerates the dev-only TLS material for Mosquitto 8883 and the Ingress (KAN-56, KAN-79).
# shortcut: dev-only certs are committed so the stack works right after clone;
# the homelab overlay replaces the mosquitto-tls and trashcanned-ingress-tls Secrets with real certificates.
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
  printf "subjectAltName=DNS:localhost,DNS:mosquitto,DNS:mosquitto.trashcanned.svc.cluster.local,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n" > /tmp/server.ext
  openssl x509 -req -in /tmp/server.csr -CA ca.crt -CAkey /tmp/ca.key -CAcreateserial -CAserial /tmp/ca.srl \
    -days $dias -extfile /tmp/server.ext -out server.crt

  openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes \
    -subj "/CN=trashcanned.localhost" -keyout ingress.key -out /tmp/ingress.csr
  printf "subjectAltName=DNS:trashcanned.localhost,DNS:trashcanned.home.arpa,DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n" > /tmp/ingress.ext
  openssl x509 -req -in /tmp/ingress.csr -CA ca.crt -CAkey /tmp/ca.key -CAserial /tmp/ca.srl \
    -days $dias -extfile /tmp/ingress.ext -out ingress.crt

  chmod 644 ca.crt server.crt server.key ingress.crt ingress.key
'
echo "ca.crt, server.crt, server.key, ingress.crt e ingress.key gerados em $(pwd)"
