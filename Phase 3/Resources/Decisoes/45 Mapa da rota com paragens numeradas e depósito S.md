---
decisao: 45
data: 2026-12-10
tickets:
  - KAN-110
---

# 45. Mapa da rota com paragens numeradas e depósito S

*KAN-110 · 2026-12-10*

**Porquê:** as paragens eram pontos sem número, difíceis de ligar à lista, e o depósito parecia mais uma paragem.

- **Marcadores numerados:** cada paragem é um círculo (`L.divIcon`) com a `ordem` a branco, laranja (`#f97316`) por recolher e verde-lima (`#9cd35e`) depois de recolhida. As tooltips mantêm-se. Porquê: o número liga o mapa à lista, e as cores mostram o progresso como antes.
- **Depósito com S:** do mesmo tamanho, com fundo escuro, borda laranja e um **S** branco de início e fim. Porquê: destaca-se das paragens sem fugir das cores do mockup.
- **Camião simulado fora do âmbito:** o camião de demonstração ([[31 Simulador do operador na rota em curso|31]]) continua a andar em linha reta entre paragens. Se for preciso que siga as ruas, fica para outro ticket.
- **Lacuna conhecida:** o frontend põe o marcador do depósito num depósito fixo (`DEPOSITO_PADRAO`), e não no `deposito_id` da rota, ao passo que o trajeto ([[44 Trajeto das rotas pelas ruas com ORS directions|44]]) parte do depósito real. Com o único depósito do seed são o mesmo ponto. Com mais depósitos, o S e o início da linha deixam de coincidir.

---

Temas: [[Rotas]] · [[Simulador]] · [[Decisões da Fase 3]]
