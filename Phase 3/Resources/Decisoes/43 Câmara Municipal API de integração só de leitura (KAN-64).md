---
decisao: 43
data: 2026-12-09
tickets:
  - KAN-64
---

# 43. Câmara Municipal: API de integração só de leitura

*KAN-64 · 2026-12-09*

**Porquê:** ativar a integração externa só de leitura prevista no `openapi_v5.yaml` (UC05), mantendo o isolamento entre serviços sem criar novas tabelas nem acoplar a Experience API diretamente ao PostgreSQL.

- Substitui a [[03 Integração com a Câmara Municipal continua PINNED|3]] quanto à implementação da camada de leitura: `GET /api/v1/exp/parceiro/contentores` (com filtro opcional `zona`) e `GET /api/v1/exp/parceiro/indicadores` (`data_inicio` e `data_fim` obrigatórios no formato `AAAA-MM-DD`).
- Autenticação dedicada por cabeçalho `X-API-Key` no `ParceiroApiKeyGuard`, validada em tempo constante contra `PARCEIRO_API_KEY` / `PARCEIRO_API_KEYS` (separada do JWT dos utilizadores via `@Public()`). Se nenhuma chave estiver configurada, todos os pedidos devolvem `401`.
- A agregação do total de recolhas por período passa por `GET /api/v1/process/rotas/recolhas/total` → `GET /api/v1/system/rotas/recolhas/total` (schema `core`), e a taxa de ocupação média lê os níveis atuais da Monitorização, preservando os três deployments independentes.
- A gestão dinâmica de chaves em base de dados (`CONFIGURACOES_INTEGRACAO`) fica fora deste incremento por não exigir migração de schema nesta fase; a rotação é feita por variável de ambiente / Kubernetes Secret (`PARCEIRO_API_KEYS`).

---

Temas: [[Backend]] · [[Segurança]] · [[Requisitos e âmbito]] · [[Decisões da Fase 3]]