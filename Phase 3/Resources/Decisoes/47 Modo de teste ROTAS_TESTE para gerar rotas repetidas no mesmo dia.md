---
decisao: 47
data: 2026-12-10
tickets:
  - KAN-111
---

# 47. Modo de teste ROTAS_TESTE para gerar rotas repetidas no mesmo dia

*KAN-111 · 2026-12-10*

**Porquê:** a regra de uma rota por dia e depósito ([[25 Geração de rotas com OpenRouteService e alternativa sem otimização|25]]) devolve 409 depois de a rota do dia ser aprovada, iniciada ou concluída, e isso impede repetir testes de geração no mesmo dia.

- **Variável de ambiente, não mudança de regra:** com `ROTAS_TESTE=true` (só esse valor) um pedido manual substitui a rota do dia em qualquer estado. A regra e a chave única `(data, deposito_id)` ficam iguais. A variável vai comentada em `.env.example` e passa pelo `docker-compose.yml`, mas não entra nos manifests k8s. Porquê: em produção nunca se apaga uma rota aprovada, em curso ou concluída, e o teste não precisa de migração.
- **Apaga recolhas, paragens e rota:** na mesma transação apagam-se primeiro as recolhas das paragens da rota antiga, depois a rota (as paragens caem em cascata), e depois cria-se a nova. Porquê: uma recolha impede apagar a sua paragem. O histórico de recolhas desse dia perde-se, o que se aceita por ser só para testes.
- **Contentores da rota do dia voltam a ser elegíveis:** `GET /system/rotas/contentores-pendentes` aceita `data` e `deposito_id` para deixar de fora a rota desse dia. A geração e a gravação usam esses parâmetros em modo de teste. Porquê: sem isto, os contentores de uma rota APROVADA ou EM_CURSO ficavam fora da nova rota, ou a gravação respondia 422. Mudou em relação ao spec, que não previa alterar a API.
- **O temporizador das 06:00 não muda:** continua a saltar um dia que já tem rota, mesmo com o modo ligado. Porquê: só o pedido manual é teste.
- **Sem eventos extra nem mudanças no frontend:** a rota apagada não gera evento MQTT/WebSocket, e a nova é anunciada como qualquer rota gerada. Não há aviso de modo de teste no ecrã.

---

Temas: [[Rotas]] · [[Backend]] · [[Decisões da Fase 3]]
