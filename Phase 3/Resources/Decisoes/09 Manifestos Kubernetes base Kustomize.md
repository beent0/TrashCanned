---
decisao: 9
data: 2026-11-30
tickets:
  - KAN-51
---

# 9. Manifestos Kubernetes: base Kustomize

*KAN-51 · 2026-11-30*

**Porquê:** a equipa precisa de levantar o sistema inteiro num cluster com um só comando, e a KAN-75 (overlays e k3d) e a KAN-76 (smoke test no CI) precisam de uma base sobre a qual construir.

- **Base Kustomize em `main/deploy/base/`**, em YAML simples, um ficheiro por componente, aplicada com `kubectl apply -k`. Tudo no namespace `trashcanned`. Porquê: a KAN-75 só acrescenta `overlays/local` e `overlays/homelab` sem mexer na base, e um namespace próprio apaga-se de uma vez.
- **TLS e NetworkPolicy saem da KAN-51 para a KAN-79** (TLS no Ingress, Service do Mosquitto na 8883, NetworkPolicy na 1883). Porquê: a 8883 depende da configuração TLS e do dynamic security da KAN-56, que ainda não existe.
- **Ingress no Traefik do k3s, não no NGINX.** Substitui o "Ingress NGINX" da decisão [[02 Três deployments no Kubernetes|2]]. O Ingress é `networking.k8s.io/v1`, sem host e sem anotações de controlador; /api/v1/exp, /ws e / vão para o experience. Porquê: o projeto ingress-nginx foi descontinuado pelo Kubernetes em março de 2026, o k3s já traz o Traefik e o Traefik passa o upgrade de WebSocket sem anotações. Sem anotações, o controlador pode mudar sem alterar o Ingress.
- **Mosquitto sem acesso de fora do cluster** até à KAN-79; para testes, `kubectl -n trashcanned port-forward svc/mosquitto 1883`. Porquê: a 1883 aceita ligações anónimas e não pode ficar num NodePort.
- **Um só `mosquitto.conf`**, movido para `main/deploy/base/`. O docker-compose monta-o daí e o Kubernetes gera o ConfigMap com `configMapGenerator`. Porquê: o Kustomize não lê ficheiros fora da sua pasta, e duas cópias acabariam diferentes.
- **Configuração:** ConfigMap `trashcanned-config` (`MQTT_URL`, `CORE_URL`, `MONITORIZACAO_URL`) carregado com `envFrom` nos três deployments. O Secret `trashcanned-db` tem as credenciais de desenvolvimento do docker-compose e o overlay do homelab substitui-o. O `DATABASE_URL` é composto no pod a partir do Secret. Porquê: as mesmas variáveis do docker-compose e a palavra-passe num só sítio.
- **Imagens `ghcr.io/beent0/trashcanned-<serviço>:latest` com `imagePullPolicy: Always`** na base; os overlays fixam `sha-<SHA curto>` com `images:`. Porquê: a base corre sempre o último `main` publicado (decisão [[08 Imagens Docker no GitHub Container Registry e cluster local|8]]).
- **Deployments:** experience e core com 2 réplicas; monitorizacao sem número fixo, gerida por um HPA (`autoscaling/v2`, 2 a 5 réplicas, 70 % de CPU). Sondas de readiness e liveness em `GET /api/v1/health`. Pedidos de 100m de CPU e 128Mi, limite de 256Mi de memória, sem limite de CPU. Porquê: o HPA precisa de um pedido de CPU como referência, e um limite de CPU estrangularia o Node.js nos picos.
- **StatefulSets:** `postgres:16-alpine` e `eclipse-mosquitto:2`, uma réplica cada, com PVC de 1Gi na StorageClass por omissão e Services headless. O PostgreSQL usa `PGDATA` numa subpasta do volume. Porquê: o `initdb` recusa uma pasta de montagem não vazia, e um Service headless dá DNS estável por pod ao StatefulSet.
- **Verificação manual em k3d** nesta tarefa: todos os pods Ready e `/api/v1/health` e `/` com 200 através do Ingress. A validação automática fica na KAN-76. Porquê: a KAN-76 já prevê um smoke test em kind no CI.

---

Temas: [[Kubernetes]] · [[Decisões da Fase 3]]
