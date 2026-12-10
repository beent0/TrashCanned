# TrashCanned — código (Fase 3)

Decisões de arquitetura: `../Phase 3/Resources/Decisoes/` (índice: `Decisões da Fase 3.md`). API: `../Phase 3/Resources/APIs/openapi_v5.yaml`.

| Pasta | Conteúdo |
|---|---|
| `backend/` | NestJS. Um só código, três deployments: `SERVICE=experience\|core\|monitorizacao` escolhe o módulo raiz (`src/<service>/`). Prefixo `/api/v1`; em todos, `GET /api/v1/health/live` (o processo responde; `/api/v1/health` é sinónimo) e `GET /api/v1/health/ready` (as dependências do próprio serviço: Postgres e MQTT, só MQTT na experience). |
| `frontend/` | React + Vite + TypeScript. Em produção é servido pelo `experience`. |
| `simulator/` | Simulador de sensores (MQTT.js): publica em `sensores/{sensor_id}/leitura`. |
| `deploy/base/` | Manifestos Kubernetes (base Kustomize), `mosquitto.conf` e `mosquitto-init.sh`, partilhados com o docker-compose. Sem Secrets: cada overlay fornece os seus. |
| `deploy/overlays/` | `local` (k3d) e `homelab`: diferenças de cada ambiente sobre a base. `local/` tem `tls/` e `secrets.yaml` (valores só para desenvolvimento); `homelab/` tem `secrets/` (Secrets cifrados com SOPS) e `ca.crt`. |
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
- Mosquitto: `localhost:8883` (TLS, sensores) e `localhost:1883` (serviços, só na máquina local). Ver [Broker MQTT](#broker-mqtt).
- Painel do simulador: http://localhost:8090. Só arranca com `SIM_ADMIN_PASSWORD` definido no `.env`; qualquer utilizador, essa palavra-passe.

## Broker MQTT

O Mosquitto 2 não aceita ligações anónimas: cada cliente autentica-se no plugin dynamic security (decisões §1).

| Porta | Para | Clientes |
|---|---|---|
| 8883 (TLS) | sensores e simulador | `SNS-…` (papel `sensor`: só publica em `sensores/{o seu id}/leitura`), `sim-observador` |
| 1883 | serviços dentro do cluster | `svc-core`, `svc-monitorizacao`, `svc-experience`, cada um só com os tópicos de que precisa |

- **`mosquitto-init`** cria os papéis e os clientes em cada arranque (no docker-compose é um serviço que corre e sai; no Kubernetes é um Job) e repõe as palavras-passe a partir do ambiente. Com `DYNSEC_DEV_SEED=true` cria também `SNS-SIM-001..003` e `sim-observador`, que só existem em desenvolvimento.
- **Palavras-passe:** valores de desenvolvimento por omissão no `docker-compose.yml` (alteráveis no `.env`, ver `.env.example`) e no Secret `trashcanned-mqtt` do Kubernetes. Cada serviço recebe `MQTT_USERNAME` e `MQTT_PASSWORD`.
- **Palavra-passe do admin:** `MQTT_ADMIN_PASSWORD` (pelo menos 12 caracteres) só é usada quando o ficheiro do dynamic security é criado no volume, no primeiro arranque. Para a mudar depois, apague o volume (`docker compose down -v`, que apaga também a base de dados) ou use `mosquitto_ctrl dynsec setClientPassword admin`.
- **Certificados:** `deploy/overlays/local/tls/` tem uma CA e certificados só para desenvolvimento para o Mosquitto (`server.crt`/`server.key`) e para o Ingress (`ingress.crt`/`ingress.key`, válido para `trashcanned.localhost` e `trashcanned.home.arpa`). Os clientes MQTT confiam em `tls/ca.crt` (`MQTT_CA` no simulador). Para os gerar de novo: `sh deploy/overlays/local/tls/gerar-certs.sh` (usa o openssl dentro do Docker).

### Testes do broker

`simulator/test/broker.test.js` (papéis e ligações) e `simulator/test/nfr34.test.js` (NFR-34) ligam-se ao broker do docker-compose e ficam desativados sem as variáveis abaixo. O CI corre-os no job `broker`. Localmente, pare primeiro o simulador, que usa os mesmos sensores:

```sh
cd main
docker compose stop simulator
docker compose run --rm mosquitto-init
cd simulator
BROKER_URL=mqtt://localhost:1883 BROKER_TLS_URL=mqtts://localhost:8883 BROKER_CA=../deploy/overlays/local/tls/ca.crt MQTT_SVC_CORE_PASSWORD=trashcanned-dev-core MQTT_SVC_MONITORIZACAO_PASSWORD=trashcanned-dev-monitorizacao MQTT_SVC_EXPERIENCE_PASSWORD=trashcanned-dev-experience MQTT_SENSOR_PASSWORD=trashcanned-dev-sensor MQTT_OBSERVER_PASSWORD=trashcanned-dev-observador NFR34_URL=mqtts://localhost:8883 NFR34_SENSOR=SNS-SIM-001 NFR34_OUTRO=SNS-SIM-002 NFR34_PASSWORD=trashcanned-dev-sensor NFR34_CA=../deploy/overlays/local/tls/ca.crt npm test
```

No Kubernetes, o 8883 está exposto pelo Service `mosquitto-mqtts` (`NodePort` 30883 → `localhost:8883` no k3d local; `LoadBalancer` no homelab); a porta 1883 fica restrita aos serviços internos por `NetworkPolicy`.

## Kubernetes local (k3d)

Precisa de Docker, [k3d](https://k3d.io), kubectl e curl. No Windows, correr no Git Bash.

```sh
cd main
sh deploy/local.sh up     # cria o cluster trashcanned, aplica deploy/overlays/local e espera até estar pronto
sh deploy/local.sh down   # apaga o cluster e os dados
```

- Aplicação: https://trashcanned.localhost:8443 (TLS de desenvolvimento; não colide com o docker-compose, na 8080)
- O Job `migrate` aplica as migrações e o seed da base de dados no `up`.
- Usa as imagens `latest` do GHCR; para ir buscar versões novas: `down` e depois `up`. Código ainda não publicado testa-se com `docker compose up --build`.
- O simulador corre fora do cluster e liga-se a `mqtts://localhost:8883` (`MQTT_CA=deploy/overlays/local/tls/ca.crt`); a porta 1883 está bloqueada fora dos pods de serviço pela `NetworkPolicy`.

## Kubernetes no homelab

O deploy é feito pelo Flux (KAN-78; é esse ticket que acrescenta `decryption: {provider: sops, secretRef: {name: sops-age}}` à Kustomization do Flux), que decifra os Segredos com a chave `sops-age` (ver [Segredos](#segredos-sops--age)). O host (`trashcanned.home.arpa`, provisório) e as tags das imagens mudam-se em `deploy/overlays/homelab/kustomization.yaml`. Deploy manual sem Flux: ver "Deploy manual" abaixo.

## Segredos (SOPS + age)

Os comandos desta secção correm a partir de `main/` (`cd main`); os caminhos `deploy/...` são relativos a essa pasta.

Pré-requisitos: `sops`, `age` (≥ 1.3 para `age-keygen -pq=false`; em versões mais antigas omitir a flag, a chave clássica X25519 é a omissão), `kubectl` e, para o deploy manual, [`yq`](https://github.com/mikefarah/yq) v4 (mikefarah).

| Onde | O quê |
|---|---|
| `deploy/overlays/local/secrets.yaml`, `local/tls/` | Segredos e TLS de desenvolvimento, em claro (só valem no k3d). |
| `deploy/overlays/homelab/secrets/*.sops.yaml` | Segredos do homelab (Secrets do Kubernetes), cifrados com SOPS (só `data`/`stringData`). |
| `/.sops.yaml` (raiz do repo) | Destinatários age: a chave do cluster homelab e uma por responsável pelo deploy. |
| `deploy/overlays/homelab/ca.crt` | CA pública do homelab (a chave privada da CA foi descartada). |

As credenciais de cada sensor não estão no git: são geradas pelo `svc-core` (decisões §18).

**Preparar um membro da equipa.** Gerar uma chave clássica (o Flux pode não suportar chaves age pós-quânticas) e enviar a chave **pública** (`age1...`) a um responsável pelo deploy:

```sh
mkdir -p ~/.config/sops/age
age-keygen -pq=false -o ~/.config/sops/age/keys.txt
```

A chave do homelab foi gerada uma vez pelo responsável pelo deploy com `age-keygen -pq=false -o ~/.config/sops/age/trashcanned-homelab.agekey`. A parte privada só existe no gestor de palavras-passe da equipa e no Segredo `sops-age` do cluster; a pública é o primeiro destinatário em `/.sops.yaml`.

**Instalar a chave do homelab no cluster** (uma vez, a partir do ficheiro guardado no gestor de palavras-passe):

```sh
kubectl create namespace flux-system --dry-run=client -o yaml | kubectl apply -f -
kubectl -n flux-system create secret generic sops-age --from-file=age.agekey=$HOME/.config/sops/age/trashcanned-homelab.agekey
```

**Rotação de um valor.** `sops edit deploy/overlays/homelab/secrets/<ficheiro>.sops.yaml`, novo valor com `openssl rand -hex 24`, commit, e depois reiniciar os pods que o usam: `kubectl -n trashcanned rollout restart deploy,statefulset`. Casos especiais:

- `POSTGRES_PASSWORD`: o Postgres só a lê no primeiro arranque, por isso correr antes `ALTER USER trashcanned PASSWORD '...'` na base de dados. `CORE_DB_PASSWORD` e `MONITORIZACAO_DB_PASSWORD` são aplicadas pelo Job `migrate` (`npm run db:roles`, `ALTER ROLE`) em cada deploy.
- `trashcanned-mqtt` `admin`: só é lido quando o ficheiro dynsec é criado. Alterar primeiro no broker: `kubectl -n trashcanned exec sts/mosquitto -- mosquitto_ctrl -u admin -P <antiga> dynsec setClientPassword admin <nova>`, e só depois no Segredo.
- `svc-core`, `svc-monitorizacao`, `svc-experience`: o Job `mosquitto-init` repõe-nas no broker em cada deploy (`setClientPassword`); basta reiniciar os deployments.
- `JWT_SECRET`: invalida as sessões, todos têm de voltar a entrar.

**Adicionar um Segredo** (exemplo `trashcanned-ors`, chave `api-key`). Se o código o exigir, juntar um valor de desenvolvimento a `deploy/overlays/local/secrets.yaml`.

```sh
F=deploy/overlays/homelab/secrets/trashcanned-ors.sops.yaml
kubectl create secret generic trashcanned-ors -n trashcanned --dry-run=client -o yaml --from-literal=api-key="$(openssl rand -hex 24)" \
  | sops encrypt --filename-override $F --input-type yaml --output-type yaml /dev/stdin > $F
```

Depois acrescentar `secrets/trashcanned-ors.sops.yaml` a `resources` em `deploy/overlays/homelab/kustomization.yaml`. Nunca pôr `namespace:` nem labels nesse kustomization: alteram o conteúdo e quebram o MAC do SOPS.

**Rotação do TLS.** Gerar para uma pasta fora do repo, recifrar os dois Segredos, copiar o novo `ca.crt` e distribuí-lo aos clientes (simulador, `MQTT_CA`; browsers):

```sh
T=$(mktemp -d)
CA_CN="TrashCanned homelab CA" sh deploy/overlays/local/tls/gerar-certs.sh $T
kubectl create secret generic mosquitto-tls -n trashcanned --dry-run=client -o yaml --from-file=$T/ca.crt --from-file=$T/server.crt --from-file=$T/server.key \
  | sops encrypt --filename-override deploy/overlays/homelab/secrets/mosquitto-tls.sops.yaml --input-type yaml --output-type yaml /dev/stdin > deploy/overlays/homelab/secrets/mosquitto-tls.sops.yaml
kubectl create secret tls trashcanned-ingress-tls -n trashcanned --dry-run=client -o yaml --cert=$T/ingress.crt --key=$T/ingress.key \
  | sops encrypt --filename-override deploy/overlays/homelab/secrets/trashcanned-ingress-tls.sops.yaml --input-type yaml --output-type yaml /dev/stdin > deploy/overlays/homelab/secrets/trashcanned-ingress-tls.sops.yaml
cp $T/ca.crt deploy/overlays/homelab/ca.crt
rm -rf $T   # apagar sempre: contém as chaves privadas em claro
```

Atalho: a chave da CA é descartada, por isso cada rotação cria uma CA nova; o caminho de evolução é o cert-manager.

**Adicionar ou remover um responsável pelo deploy.** Editar `age:` em `/.sops.yaml` e recifrar:

```sh
for f in deploy/overlays/homelab/secrets/*.sops.yaml; do sops updatekeys -y "$f"; done
```

Ao remover alguém, renovar também todos os valores: a chave antiga continua a decifrar o histórico do git.

**Deploy manual (sem Flux).** Decifrar e aplicar cada Segredo, depois aplicar o resto do overlay:

```sh
cd main
kubectl apply -f deploy/base/namespace.yaml
for f in deploy/overlays/homelab/secrets/*.sops.yaml; do sops -d "$f" | kubectl apply -f -; done
kubectl kustomize deploy/overlays/homelab | yq 'select(.kind != "Secret")' | kubectl apply -f -
```

Nunca fazer commit de `*.agekey` nem de saída decifrada.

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

### Testes com Postgres

`npm run test:db` em `backend/` corre os `*.db-spec.ts` contra um Postgres real (locks e SQL dos repositórios, e os limites de tempo do pool com uma ligação meio aberta, que demoram cerca de 20 s). O CI corre-os no job `backend-db`. Os testes apagam as tabelas, por isso só aceitam uma base de dados cujo nome acabe em `_test`. Localmente, crie-a no Postgres do docker-compose, ao lado da base de dados de desenvolvimento:

```bash
docker compose up -d postgres
docker compose exec postgres createdb -U trashcanned trashcanned_test   # só da primeira vez
cd backend
export DATABASE_URL=postgresql://trashcanned:trashcanned@localhost:5432/trashcanned_test
npx prisma migrate deploy && npm run test:db
```

## Regras de trabalho

- `main` está protegido: tudo entra por pull request, com 1 revisão e o CI verde.
- Ramos: `<tipo>/KAN-<n>-<descricao>` (ex.: `feat/KAN-27-consumidor-leituras`). Tipos: `feat`, `fix`, `chore`, `docs`, `test`.
- Commits em Conventional Commits, com a chave do Jira (ex.: `feat(monitorizacao): KAN-27 consumir leituras`).
- Definition of Done: código revisto, testes a passar, lint sem erros, OpenAPI atualizado se a API mudou, decisão nova registada no documento de decisões da Fase 3, tarefa do Jira movida para Concluído.
