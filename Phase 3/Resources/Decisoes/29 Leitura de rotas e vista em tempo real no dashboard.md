---
decisao: 29
data: 2026-12-08
tickets:
  - KAN-87
---

# 27. Leitura de rotas na API e vista de rotas em tempo real

*KAN-87 · 2026-12-08*

**Porquê:** a geração de rotas ([[25 Geração de rotas com OpenRouteService e alternativa sem otimização|25]]) criava rotas na base de dados e publicava `rota.gerada` por MQTT/WebSocket, mas faltavam os endpoints de leitura (`GET`) nos três níveis de API e o ecrã `VistaRotas` ainda lia apenas `ROTAS_MOCK`.

- **Leitura em System e Process (`GET /system/rotas`, `/system/rotas/:rotaId`, `/process/rotas`, `/process/rotas/:rotaId`):** paginação `{ total, page, limit, items }` alinhada com `openapi_v5.yaml`, filtrável por `estado`, `operador_id` e `data`, ordenada por `data` descendente e `id` descendente com paragens por `ordem` ascendente (`recolhida: paragem.recolha !== null`). Erros de validação devolvem `400`; rota inexistente devolve `404`.
- **Visibilidade por perfil na Experience (`GET /exp/rotas` e `/exp/rotas/:rotaId`):** acessível a `SUPERVISOR` e `OPERADOR`. Quando o utilizador é `OPERADOR`, `GET /exp/rotas` força `operador_id = user.sub` e `GET /exp/rotas/:rotaId` responde `403` se `rota.operador_id !== user.sub`.
- **Vista de rotas ligada à API no frontend (`App.tsx` + `VistaRotas.tsx`):** quando autenticado online, carrega `GET /api/v1/exp/rotas`, cruza as paragens com os contentores já recebidos para mostrar zona, coordenadas e nível de enchimento, preserva o modo offline com `ROTAS_MOCK` e disponibiliza ao `SUPERVISOR` o botão **Gerar rota** (`POST /api/v1/exp/rotas/gerar`) com apresentação clara de erros `409` e `422`.
- **Atualização em tempo real e indicador de fallback:** `App.tsx` subscreve `rota.gerada` e `rota.atualizada` em `useEventosTempoReal` para recarregar as rotas sem recarregar a página, e `VistaRotas` assinala explicitamente quando `otimizada === false` (fallback por vizinho mais próximo).

---

Temas: [[Rotas]] · [[Backend]] · [[WebSocket]] · [[Segurança]] · [[Decisões da Fase 3]]
