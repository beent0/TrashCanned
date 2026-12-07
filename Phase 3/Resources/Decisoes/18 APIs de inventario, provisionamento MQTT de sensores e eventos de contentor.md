---
decisao: 17
data: 2026-12-07
tickets:
  - KAN-55
---

# 17. APIs de inventário, provisionamento MQTT de sensores e eventos de contentor

*KAN-55 · 2026-12-07*

**Porquê:** o inventário de contentores e sensores (UC03, UC04) só tinha um endpoint provisório de leitura e não provisionava credenciais MQTT no Mosquitto (FR-04) nem publicava alterações para a Monitorização sincronizar a `copia_contentores`.

- **Separação API-led em três camadas (`experience` → `process` → `system`):** os controladores `/api/v1/system/contentores` e `/api/v1/system/sensores` acedem ao PostgreSQL (schema `core`), enquanto `/api/v1/process/*` orquestra a System API por HTTP com o token interno (`INTERNAL_SERVICE_TOKEN`), mantendo a fronteira definida na decisão [[02 Três deployments no Kubernetes|2]].
- **Provisionamento dinâmico de sensores no Mosquitto (`$CONTROL/dynamic-security/v1`):** ao criar um sensor em `POST /api/v1/process/sensores`, o `core` gera uma palavra-passe aleatória, envia `createClient` (`clientid = username = sensor.id`) e `addClientRole` (`sensor`) com correlação por `correlationData`, e devolve `mqtt_password` uma única vez na resposta `201`. Se o broker falhar, a criação na System API é revertida (`DELETE`). Na remoção (`DELETE /sensores/{id}`), o cliente é apagado com `deleteClient`. Porquê: garante isolamento por tópico (`sensores/%c/leitura`, decisão [[14 Mosquitto com TLS, dynamic security e papéis por cliente|14]]) sem expor segredos nas listagens seguintes.
- **Publicação de eventos `eventos/contentor/atualizado` (QoS 1):** a Process API publica `{ op: 'CRIADO' | 'ALTERADO' | 'REMOVIDO', contentor_id, contentor?, sensor_id? }` após criações, edições, remoções e mudanças de associação sensor–contentor, desbloqueando a sincronização da cópia local na Monitorização (`KAN-81`).
- **Atualização de `associado_em` apenas quando muda o contentor:** em `PATCH /system/sensores/{id}`, `associado_em` é atualizado com a data/hora corrente sempre que `contentor_id` passa a apontar para um novo contentor (e limpo quando desassociado), aplicando a regra da decisão [[04 Sensor de volume mensagem, contentor e calibração|4]].
- **Integridade na remoção (`409 Conflict`):** `DELETE /contentores/{id}` executa uma transação que bloqueia contentores em rotas ativas (`GERADA`, `APROVADA`, `EM_CURSO`) ou com histórico de paragens/recolhas e desassocia o sensor (`contentor_id = NULL`) antes de apagar; `DELETE /sensores/{id}` bloqueia sensores com calibrações registadas.
- **Composição na Experience API e RBAC granular:** `GET /api/v1/exp/contentores` combina a paginação do `core` com o nível atual (`nivel_atual` e `nivel_estado`) de `GET /api/v1/process/monitorizacao/contentores`. As operações de escrita em contentores e criação/remoção de sensores ficam restritas a `ADMIN`; em `PATCH /api/v1/exp/sensores/{id}`, `TECNICO` apenas pode alterar `estado` (`403` se tentar alterar `contentor_id`).

---

Temas: [[Backend]] · [[MQTT]] · [[Segurança]] · [[Sensores]] · [[Decisões da Fase 3]]