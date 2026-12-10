---
decisao: 46
data: 2026-12-10
tickets:
  - KAN-110
---

# 46. Trajeto pedido só quando a rota ou a ordem mudam

*KAN-110 · 2026-12-10*

**Porquê:** os eventos dos sensores em tempo real reconstroem a rota no ecrã muitas vezes, e cada pedido de trajeto ([[44 Trajeto das rotas pelas ruas com ORS directions|44]]) gasta quota diária do ORS na HeiGIT ([[41 OpenRouteService em api.heigit.org|41]]).

- **Chave = rota + ordem das paragens:** o frontend só volta a pedir o trajeto quando muda o id da rota selecionada ou a sequência dos `contentor_id`. Uma resposta atrasada de uma rota anterior é ignorada. Não há cache no backend. Porquê: um ajuste de ordem pede um trajeto novo, uma leitura de sensor não pede nada, e uma cache no servidor era mais código para um caso que esta regra já resolve.
- **Alternativa com linhas retas e aviso:** se o pedido falhar por qualquer motivo, o mapa desenha as linhas retas de antes e mostra "Trajeto aproximado (ORS indisponível)" por baixo. No modo offline de demonstração desenha linhas retas sem aviso, porque aí não há backend. Porquê: o mapa nunca fica sem rota, e o aviso diz que a linha não é a real.
- **Sem linha enquanto carrega:** até chegar a resposta só aparecem os marcadores. Porquê: assim a linha não salta de reta para o trajeto pelas ruas a meio da leitura. Mudou em relação ao spec, que só falava de linhas retas em caso de falha.

---

Temas: [[Rotas]] · [[Decisões da Fase 3]]
