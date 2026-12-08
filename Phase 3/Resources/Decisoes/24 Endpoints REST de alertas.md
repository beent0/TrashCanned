---
decisao: 24
data: 2026-12-08
tickets:
  - KAN-82
---

# 24. Endpoints REST de alertas

*KAN-82 · 2026-12-08*

**Porquê:** o backend já criava alertas de enchimento ([[16 Alertas de enchimento|17]]) e expunha os níveis dos contentores na API ([[18 Nível dos contentores na API|18]]), mas não havia endpoints REST para listar, reconhecer nem resolver alertas no serviço de Monitorização nem na Experience API.

- **Listar na Monitorização (`GET /process/alertas`):** página `{ total, page, limit, items }` com `Alerta` em snake_case (`alertaParaEvento`), filtrável por `estado` e `tipo` (listas separadas por vírgulas, `400` se algum valor ou paginação for inválido) e `contentor_id`. Ordenação por `estado` ascendente (`ATIVO`, `RECONHECIDO`, `RESOLVIDO`), depois `data` descendente e `id` descendente, para mostrar os alertas ativos mais recentes primeiro.
- **Reconhecer e resolver na Monitorização (`PATCH /process/alertas/:alertaId/reconhecer` e `resolver`):** recebem `{ utilizador_id }` (`400` se inválido), devolvem `404` se o alerta não existir e `422` se a transição não for permitida (`reconhecer` só aceita `ATIVO`; `resolver` aceita `ATIVO` ou `RECONHECIDO`, rejeitando `RESOLVIDO`).
- **Publicação MQTT nas transições:** após atualizar a base de dados, os endpoints `reconhecer` e `resolver` publicam o `Alerta` atualizado em `eventos/alerta/atualizado` (`TOPICO_ALERTA_ATUALIZADO`). Falha no broker é registada em log de aviso sem falhar o pedido HTTP, para que uma indisponibilidade momentânea do MQTT não bloqueie a operação de utilizadores.
- **Regras de visibilidade e perfis na Experience (`GET`, `PATCH /exp/alertas*`):**
  - `GET /exp/alertas` aceita `ADMIN`, `SUPERVISOR`, `OPERADOR` e `TECNICO`. `TECNICO` só vê `SENSOR_SEM_COMUNICACAO`; `OPERADOR` e `SUPERVISOR` só veem `CONTENTOR_QUASE_CHEIO` e `CONTENTOR_CHEIO`; `ADMIN` vê todos. Se o filtro `tipo` pedido não intersetar os tipos visíveis do perfil, devolve página vazia sem chamar a Monitorização.
  - `PATCH /exp/alertas/:alertaId/reconhecer` e `resolver` aceitam `SUPERVISOR`, `OPERADOR` e `TECNICO` (excluindo `ADMIN`, conforme o OpenAPI) e encaminham `{ utilizador_id: user.sub }` com o token de serviço interno, devolvendo `502` se a Monitorização estiver indisponível e reencaminhando `404`/`422`/`400`.
- **Testes pelos dois controladores:** controlador da Monitorização testado com `PrismaService` e `Publicador` falsos (listagem, filtros, transições `404`/`422`/`400`, resiliência à falha MQTT) e controlador da Experience testado com `fetch` falso (filtragem por perfil, reencaminhamento de `utilizador_id`, `502` e erros a montante).

---

Temas: [[Monitorização]] · [[Backend]] · [[Segurança]] · [[Decisões da Fase 3]]
