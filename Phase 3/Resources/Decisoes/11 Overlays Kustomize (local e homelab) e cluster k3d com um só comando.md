---
decisao: 11
data: 2026-12-05
tickets:
  - KAN-75
---

# 11. Overlays Kustomize (local e homelab) e cluster k3d com um só comando

*KAN-75 · 2026-12-05*

**Porquê:** a equipa deve conseguir testar o Kubernetes no portátil sem o homelab ligado, e a mesma base (decisão [[09 Manifestos Kubernetes base Kustomize|9]]) tem de servir os dois ambientes com as suas diferenças: host, réplicas, armazenamento, versões das imagens e credenciais.

- **Dois overlays sobre a base, sem a alterar:** `main/deploy/overlays/local` e `main/deploy/overlays/homelab`. Porquê: cada ambiente só declara o que muda, e a KAN-76 pode reutilizar a base ou o overlay local.
- **Script POSIX `main/deploy/local.sh` com `up` e `down`**, em vez de um Makefile. Porquê: corre no Linux, no Mac e no Git Bash do Windows sem instalar `make`.
- **`up` idempotente:** cria o cluster `trashcanned` ou arranca-o se já existir, aplica o overlay, espera pelo rollout de todos os workloads e depois por 200 em `/api/v1/health` através do Ingress; falha com código diferente de zero se não ficar pronto. Porquê: repetir o comando recupera de um cluster parado ou criado a meio, e quem o corre sabe se o sistema funciona.
- **Todas as chamadas ao `kubectl` levam `--context k3d-trashcanned`** e o k3d não muda o contexto atual. Porquê: o script nunca pode alterar o homelab ou outro cluster por engano.
- **Host `trashcanned.localhost` na porta 8081.** Porquê: `*.localhost` resolve para 127.0.0.1 sem editar o ficheiro hosts, e a 8080 fica para o docker-compose, por isso os dois podem correr ao mesmo tempo.
- **Local com as imagens `latest` do GHCR, sem `k3d image import`.** Substitui, para o overlay local, o "os overlays fixam `sha-<SHA curto>`" da decisão [[09 Manifestos Kubernetes base Kustomize|9]]. Porquê: o cluster local deve correr o último `main` sem build nem login; código ainda não publicado testa-se com `docker compose up --build`.
- **Local com uma réplica de core e de experience e o HPA do monitorizacao de 1 a 2.** Porquê: cabe num portátil e o HPA continua a poder ser testado.
- **Homelab:** réplicas e recursos da base, StorageClass `local-path` explícita, as três imagens da aplicação fixas em `sha-16d87a5` e host provisório `trashcanned.home.arpa` até se saber o nome real. Porquê: deploys reproduzíveis e volumes num sítio previsível.
- **Secret `trashcanned-db` do homelab gerado a partir de `deploy/overlays/homelab/.env`**, ignorado pelo Git, com um `.env.example` no repositório; sem o `.env`, o `kubectl apply -k` falha. Porquê: a palavra-passe não fica no Git e as credenciais de desenvolvimento da base nunca chegam ao homelab. Mudar a palavra-passe depois do primeiro deploy obriga também a um `ALTER USER` no PostgreSQL.
- **O simulador continua fora do cluster** (decisão [[02 Três deployments no Kubernetes|2]]); o Mosquitto só é acessível com `port-forward`.
- **Fora do âmbito:** TLS, Mosquitto na 8883 e NetworkPolicy (KAN-79), smoke test no CI (KAN-76) e deploy real no homelab. Quando a KAN-56 entrar, o overlay do homelab tem de substituir também o Secret TLS, o Secret `trashcanned-mqtt` e desligar o `DYNSEC_DEV_SEED`.
- **Verificação manual em k3d:** `up` num cluster novo e num cluster já existente, todos os pods Ready, 200 em `/api/v1/health` e `/` através do Ingress, e `down` apaga o cluster. O overlay do homelab foi só renderizado: host, tags, StorageClass e Secret corretos, e falha sem o `.env`.

---

Temas: [[Kubernetes]] · [[Segurança]] · [[Decisões da Fase 3]]
