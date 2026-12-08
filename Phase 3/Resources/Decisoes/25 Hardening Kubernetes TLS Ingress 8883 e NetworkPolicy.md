---
decisao: 25
data: 2026-12-08
tickets:
  - KAN-79
---

# 25. Hardening Kubernetes: TLS no Ingress, Service 8883 e NetworkPolicy na 1883

*KAN-79 · 2026-12-08*

**Porquê:** a base Kustomize ([[09 Manifestos Kubernetes base Kustomize|9]]) expunha o Ingress apenas por HTTP sem TLS, não publicava a porta 8883 do Mosquitto para fora do cluster e não restringia o acesso à porta 1883 sem TLS no cluster (decisão [[01 Só MQTT, com o Eclipse Mosquitto|1]]).

- **Ingress com TLS (`trashcanned-ingress-tls`):** a base gera o Secret `trashcanned-ingress-tls` (`type: kubernetes.io/tls`) a partir de `deploy/base/tls/ingress.crt` e `ingress.key` (certificado EC P-256 só para desenvolvimento, válido para `trashcanned.localhost` e `trashcanned.home.arpa`), e `ingress.yaml` declara `spec.tls`. Os overlays `local` e `homelab` preenchem `spec.tls[0].hosts` com o respetivo domínio. No homelab, este Secret (ou cert-manager) substitui o certificado de desenvolvimento.
- **`local.sh` em HTTPS e 8883:** o script `deploy/local.sh` mapeia `127.0.0.1:8443` para `443@loadbalancer` do Traefik e `127.0.0.1:8883` para o `NodePort` `30883`, verificando `https://trashcanned.localhost:8443/api/v1/health` no arranque.
- **Exposição dedicada do Mosquitto 8883 (`mosquitto-mqtts`):** o `Service` headless `mosquitto` mantém-se para o `StatefulSet` e descoberta interna, e um novo `Service` `mosquitto-mqtts` expõe apenas a porta `8883` (`LoadBalancer` na base e no homelab; `NodePort` `30883` no overlay `local`), sem passar pelo Ingress HTTP.
- **`NetworkPolicy` `mosquitto-ingress` na porta 1883:** restringe o tráfego de entrada na porta `1883` do pod `mosquitto` exclusivamente aos pods do namespace `trashcanned` com `app` em `{core, monitorizacao, experience, mosquitto-init}`, mantendo a porta `8883` acessível a clientes externos (sensores/simulador). O Job `mosquitto-init` passa a declarar a label `app: mosquitto-init` para continuar a inicializar o dynamic security na 1883.
- **Secrets no homelab:** além de `trashcanned-db`, o overlay `homelab` desativa `DYNSEC_DEV_SEED` no Job `mosquitto-init` para não criar clientes de simulador em produção, mantendo a nota de substituição de `mosquitto-tls`, `trashcanned-ingress-tls`, `trashcanned-mqtt` e `trashcanned-auth` fora do Git (KAN-77).

---

Temas: [[Kubernetes]] · [[Segurança]] · [[MQTT]] · [[Decisões da Fase 3]]
