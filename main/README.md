# TrashCanned — código (Fase 3)

Decisões de arquitetura: `../Phase 3/Resources/TrashCanned_Fase3_Decisoes.pdf`. API: `../Phase 3/Resources/APIs/openapi_v5.yaml`.

| Pasta | Conteúdo |
|---|---|
| `backend/` | NestJS. Um só código, três deployments: `SERVICE=experience\|core\|monitorizacao` escolhe o módulo raiz (`src/<service>/`). Prefixo `/api/v1`, `GET /api/v1/health` em todos. |
| `frontend/` | React + Vite + TypeScript. Em produção é servido pelo `experience`. |
| `simulator/` | Simulador de sensores (MQTT.js): publica em `sensores/{sensor_id}/leitura`. |
| `deploy/base/` | Manifestos Kubernetes (base Kustomize) e `mosquitto.conf`, partilhado com o docker-compose. |
| `deploy/overlays/` | `local` (k3d) e `homelab`: diferenças de cada ambiente sobre a base. |
| `Dockerfile` | Uma imagem por deployment: `docker build --target experience\|core\|monitorizacao .` |

## Correr tudo

```sh
cd main
docker compose pull   # imagens mais recentes do main (GHCR, sem login)
docker compose up
# ou, para testar código local:
docker compose up --build
```

Com `--build`, a imagem construída fica com a mesma tag (`ghcr.io/beent0/trashcanned-<serviço>:latest`) e esconde a do GHCR até ao próximo `docker compose pull`.

- Aplicação: http://localhost:8080 (experience, serve o React e `/api/v1`)
- PostgreSQL 16: `localhost:5432` (credenciais em `.env.example`)
- Mosquitto: `localhost:1883` (sem TLS nem autenticação até ao KAN-56)
- Painel do simulador: http://localhost:8090. Só arranca com `SIM_ADMIN_PASSWORD` definido no `.env`; qualquer utilizador, essa palavra-passe.

## Kubernetes local (k3d)

Precisa de Docker, [k3d](https://k3d.io), kubectl e curl. No Windows, correr no Git Bash.

```sh
cd main
sh deploy/local.sh up     # cria o cluster trashcanned, aplica deploy/overlays/local e espera até estar pronto
sh deploy/local.sh down   # apaga o cluster e os dados
```

- Aplicação: http://trashcanned.localhost:8081 (não colide com o docker-compose, na 8080)
- Usa as imagens `latest` do GHCR; para ir buscar versões novas: `down` e depois `up`. Código ainda não publicado testa-se com `docker compose up --build`.
- O simulador corre fora do cluster. O Mosquitto só é acessível com `kubectl --context k3d-trashcanned -n trashcanned port-forward svc/mosquitto 1883`.

## Kubernetes no homelab

```sh
cd main
cp deploy/overlays/homelab/.env.example deploy/overlays/homelab/.env   # definir POSTGRES_PASSWORD
kubectl apply -k deploy/overlays/homelab
```

O host (`trashcanned.home.arpa`, provisório) e as tags das imagens mudam-se em `deploy/overlays/homelab/kustomization.yaml`.

## Imagens publicadas

Cada merge para `main` publica as imagens no GitHub Container Registry, com as tags `latest` e `sha-<SHA curto do commit>` (7 caracteres):

```sh
docker pull ghcr.io/beent0/trashcanned-<core|monitorizacao|experience|simulator>:latest
```

## Desenvolver sem Docker

```sh
cd main/backend && npm ci && SERVICE=experience PORT=8080 npm run start:dev
cd main/frontend && npm ci && npm run dev   # proxy /api e /ws para :8080
```

Testes: `npm test` e `npm run test:e2e` em `backend/`; `npm run lint` em cada pasta.

## Regras de trabalho

- `main` está protegido: tudo entra por pull request, com 1 revisão e o CI verde.
- Ramos: `<tipo>/KAN-<n>-<descricao>` (ex.: `feat/KAN-27-consumidor-leituras`). Tipos: `feat`, `fix`, `chore`, `docs`, `test`.
- Commits em Conventional Commits, com a chave do Jira (ex.: `feat(monitorizacao): KAN-27 consumir leituras`).
- Definition of Done: código revisto, testes a passar, lint sem erros, OpenAPI atualizado se a API mudou, decisão nova registada no documento de decisões da Fase 3, tarefa do Jira movida para Concluído.
