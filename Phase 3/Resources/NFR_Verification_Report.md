# TrashCanned — Verificação de Requisitos Não Funcionais (KAN-62)

*Ticket: KAN-62 · Data: 2026-12-07*

Este documento regista os artefactos de teste de carga (`main/tests/k6/`) e os resultados de verificação dos Requisitos Não Funcionais (NFR) da Fase 3, de acordo com a nota [[Decisoes/06 Requisitos não funcionais alterados|6. Requisitos não funcionais alterados]].

---

## Resumo por NFR

| Requisito | Critério (Fase 3) | Evidência / Script | Estado |
|---|---|---|---|
| **NFR-05** | Sem perda de leituras confirmadas em reinício; leituras repetidas não geram alertas duplicados; inválidas vão para `erros/leituras`. | `main/backend/src/monitorizacao/ingestao-leituras.ts` (`customHandleAcks` após COMMIT + chave única `(sensor_id, data_hora)`); deduplicação validada em `verify-nfr-local.mjs` (30 leituras críticas em 3 contentores → exatamente 6 alertas únicos). | Validado em lógica/config; cenário de reinício do broker em `docker-compose` requer execução com `docker compose`. |
| **NFR-09 (Ingestão 50/s · 5 min)** | `50 leituras/s` durante 5 min sem crescimento contínuo de `$SYS/broker/store/messages/count`; `max_queued_messages` validado. | `main/deploy/base/mosquitto.conf` (`max_queued_messages 30000`, `persistence true`, `persistent_client_expiration 1d`, `max_inflight_messages 100`); `main/tests/k6/verify-nfr09.mjs`; `main/tests/k6/run-nfr.sh`. | Configuração validada (`max_queued_messages=30000`); execução de 5 min no Mosquitto requer `docker compose` + `k6`. |
| **NFR-09 (Escalabilidade 2+ réplicas)** | `monitorizacao` escala para 2 ou mais réplicas sem alterações de código. | `main/backend/src/monitorizacao/topicos.ts` (`$share/monitorizacao/sensores/+/leitura` e `$share/monitorizacao/eventos/recolha/registada`); `main/deploy/base/monitorizacao.yaml` (HPA `minReplicas: 2`, `maxReplicas: 5`, target CPU 70%); `run-nfr.sh` (`--scale monitorizacao=2`). | Validado em manifesto/código; teste multi-pod/multi-contentor requer `docker compose` ou `k3d`. |
| **NFR-34** | Cada sensor só publica em `sensores/{sensor_id}/leitura`; broker recusa outros tópicos (PUBACK `0x87`). | `main/deploy/base/mosquitto-init.sh` (`sensores/%c/leitura` com `clientId = username`) e `main/simulator/test/nfr34.test.js` (executado no job `broker` do CI). | Coberto no CI (`broker` job). |
| **Latência da API (`p95 < 500 ms`)** | API Experience & System com `p95 < 500 ms` sob carga sustentada. | `main/tests/k6/api-load.js` (`k6`, `p(95)<500`, `rate<0.01`) e `main/tests/k6/verify-nfr-local.mjs`. | **Medido localmente:** `p95 = 88.04 ms` (250 pedidos, 15 concorrentes, `353.3 req/s`, 0 erros). |
| **Alerta no ecrã (`< 5 s`)** | Alerta visível no ecrã em `< 5 s`. | `main/tests/k6/alert-latency.js` (`k6`, limiar `p(95)<5000`, modo Socket.IO `/ws` e fallback polling) e `verify-nfr-local.mjs`. | **Medido localmente (avaliação + API):** avaliação `max = 2.398 ms`; refresh REST `p95 = 135.94 ms`. Socket.IO em direto depende da `KAN-46`. |

---

## Resultados Medidos (Ambiente Local — Node.js 22, 2026-12-07)

Executado via `node main/tests/k6/verify-nfr09.mjs && node main/tests/k6/verify-nfr-local.mjs` contra o servidor unificado (`http://127.0.0.1:3000`, mock Prisma em memória):

- **Configuração Mosquitto & Kubernetes (`verify-nfr09.mjs`):**
  - `max_queued_messages`: `30000` (≈ 10 min ao pico de 50 leituras/s)
  - `persistence`: `true` (`persistent_client_expiration 1d`)
  - `monitorizacao` HPA: `minReplicas: 2`, `maxReplicas: 5`
  - Subscrição partilhada: `$share/monitorizacao/sensores/+/leitura`
- **Carga HTTP (`250` pedidos, concorrência `15`, `353.3 req/s`, `0` falhas):**
  - `POST /api/v1/exp/auth/login`: `229.79 ms`
  - Global `p50`: `39.42 ms` · **`p95`: `88.04 ms`** · `p99`: `236.47 ms` · `max`: `305.84 ms`
  - `GET /api/v1/health` `p95`: `26.22 ms`
  - `GET /api/v1/exp/me` `p95`: `71.09 ms`
  - `GET /api/v1/exp/contentores?limit=100` `p95`: `135.94 ms`
  - `GET /api/v1/exp/contentores?estado=AVISO,CRITICO` `p95`: `101.96 ms`
- **Ingestão e Avaliação de Alertas (`500` leituras):**
  - Débito em memória (`IngestaoLeituras.processarLeitura` + `avaliarAlertas`): `48845.3 leituras/s`
  - Deduplicação de alertas: `30` leituras críticas (`96%`) em 3 contentores geraram exatamente `6` alertas (`CONTENTOR_QUASE_CHEIO` + `CONTENTOR_CHEIO` por contentor)
  - Latência máxima de avaliação e emissão de evento de alerta: `2.398 ms`

---

## Execução Completa (5 min · Mosquitto + PostgreSQL + k6)

Num ambiente com `docker`, `k6` e `node`:

```sh
cd main
sh tests/k6/run-nfr.sh
```

Este comando arranca 2 réplicas de `monitorizacao` (`--scale monitorizacao=2`), configura o simulador para `INTERVAL_MS=60` (`50 leituras/s` nos 3 sensores), monitoriza `$SYS/broker/store/messages/count` durante 5 minutos (`verify-nfr09.mjs --watch`) e executa `api-load.js` e `alert-latency.js` em `k6`.
