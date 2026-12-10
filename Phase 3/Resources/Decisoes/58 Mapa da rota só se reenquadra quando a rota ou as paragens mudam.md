---
decisao: 58
data: 2026-12-10
tickets:
  - KAN-114
---

# 58. Mapa da rota só se reenquadra quando a rota ou as paragens mudam

*KAN-114 · 2026-12-10*

**Porquê:** na página de rotas o mapa voltava ao enquadramento da rota a cada 5 s e perdia o zoom de quem o estava a ver. Não havia polling: cada leitura do simulador chega por WebSocket ([[20 WebSocket gateway e eventos em tempo real no dashboard|20]]) como `nivelAtualizado`, reconstrói a rota ativa, e o mapa era destruído e criado de novo.

- **O mapa Leaflet vive enquanto há rota:** o efeito que cria o mapa depende só de haver rota e do modo ajustar, não do objeto da rota. Um evento de nível já não apaga o mapa nem volta a carregar os tiles.
- **`fitBounds` só com rota ou paragens novas:** usa a mesma chave (id da rota + ordem dos contentores) que já decide o pedido do trajeto ([[46 Trajeto pedido só quando a rota ou a ordem mudam|46]]). Mudar de rota, ajustar paragens ou voltar do modo ajustar enquadra a rota; leituras dos sensores não.
- **Marcadores continuam ao vivo:** marcadores, linha e camião continuam a ser redesenhados a cada evento, para as paragens recolhidas mudarem de cor em tempo real ([[45 Mapa da rota com paragens numeradas e depósito S|45]]).
- **Sem polling a remover:** o frontend não tem temporizadores de atualização; só o painel do simulador consulta o seu `/estado` a cada segundo, porque não tem WebSocket.
- **Testes:** o frontend não tem testes de componentes com Leaflet; verificado com lint e typecheck; o zoom mantido com o simulador ligado verifica-se à mão no browser.

---

Temas: [[Rotas]] · [[Decisões da Fase 3]]
