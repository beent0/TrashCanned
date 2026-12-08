---
decisao: 19
data: 2026-12-07
tickets:
  - KAN-62
---

# 19. Testes de carga e verificação de NFR

*KAN-62 · 2026-12-07*

**Porquê:** os requisitos não funcionais da Fase 3 ([[06 Requisitos não funcionais alterados|6]]) exigem provar 50 leituras/s durante 5 minutos sem acumulação de mensagens no Mosquitto (`$SYS/broker/store/messages/count`), `p95 < 500 ms` na API, alerta no ecrã em `< 5 s` e escalabilidade da Monitorização para 2+ réplicas sem alterações de código.

- **Scripts em `main/tests/k6/`:** o repositório passa a incluir `api-load.js` (`k6`, `p(95) < 500 ms` e taxa de falha `< 1%`), `alert-latency.js` (`k6`, limiar `< 5000 ms` por WebSocket `/ws` quando disponível ou polling REST), `verify-nfr09.mjs` (validação da configuração e amostragem de `$SYS/broker/store/messages/count`), `verify-nfr-local.mjs` (benchmark local em Node.js) e `run-nfr.sh` (orquestração no `docker-compose` com `--scale monitorizacao=2` e simulador a `INTERVAL_MS=60`).
- **Carga MQTT de 50 leituras/s gerada pelo simulador ([[07 Simulador de sensores|7]]) e por `verify-nfr09.mjs`:** o `k6` padrão não traz cliente MQTT embutido sem extensão `xk6-mqtt`. Porquê: manter `k6` padrão para HTTP/WebSocket e usar o simulador existente (`3` sensores com `INTERVAL_MS=60`) mais `mqtt` em Node.js evita dependências externas ou binários `xk6` customizados no ambiente da equipa.
- **Observação do Mosquitto via `$SYS/broker/store/messages/count`:** substitui o painel do RabbitMQ referido no SDD da Fase 2 e valida `max_queued_messages = 30000` ([[14 Mosquitto com TLS, dynamic security e papéis por cliente|14]]).
- **Relatório registado em `Phase 3/Resources/NFR_Verification_Report.md`:** contém a matriz por NFR, as medições locais iniciais (`p95 = 88.04 ms` em carga HTTP, avaliação de alerta `max = 2.398 ms` e deduplicação NFR-05) e o comando para completar a medição de 5 minutos com `docker-compose` e `k6`.

---

Temas: [[Monitorização]] · [[MQTT]] · [[Requisitos e âmbito]] · [[Decisões da Fase 3]]
