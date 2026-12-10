---
decisao: 44
data: 2026-12-10
tickets:
  - KAN-110
---

# 44. Trajeto das rotas pelas ruas com ORS directions

*KAN-110 · 2026-12-10*

**Porquê:** o mapa da rota ligava o depósito e as paragens com linhas retas, e um camião não anda assim. O supervisor não conseguia avaliar uma rota gerada antes de a aprovar, e o operador não via o caminho que ia fazer.

- **Pedido pela rota, nas três camadas:** `GET /exp/rotas/{rotaId}/trajeto` → `GET /process/rotas/{rotaId}/trajeto` → `POST /system/otimizacao/direcoes`. O Process lê a rota, o depósito da rota (`deposito_id`) e as coordenadas dos contentores, e monta depósito → paragens por `ordem` → depósito. As três respostas são `TrajetoDto` (`{ coordenadas: [lat, lng][] }`). Porquê: o browser nunca envia coordenadas, a `ORS_API_KEY` fica no backend, e a Experience reutiliza a regra de acesso do detalhe da rota (403 a um operador noutra rota).
- **Reutiliza o adaptador `direcoes` da KAN-91, sem adaptador novo:** o spec previa um `POST /system/trajeto` próprio. Mas a KAN-91 ([[42 Distância e duração por estrada ao ajustar rotas com ORS directions|42]]) já chamava o ORS `/directions/driving-hgv`. O adaptador passou a pedir o endpoint `/geojson` e devolve também a linha, convertida de `[lng, lat]` para `[lat, lng]`. Porquê: um só adaptador ORS para directions e menos código. O custo é que o ajuste de rotas também recebe a linha, que não usa, e passa a exigir uma geometria válida. Uma resposta com resumo bom mas sem linha passaria a 503 e cairia na distância em linha reta. Não acontece com o `/geojson`, que traz sempre a linha.
- **Calculado a cada pedido, sem guardar:** o trajeto não fica na base de dados, nem se aproveita a geometria do VROOM da geração. Porquê: assim segue sempre a ordem atual das paragens, depois de um ajuste manual ou da alternativa por vizinho mais próximo ([[25 Geração de rotas com OpenRouteService e alternativa sem otimização|25]]), e não foi preciso migração.
- **Um só sinal de falha (503):** sem chave, sem resposta, timeout de 10 s, resposta não 2xx ou sem linha. O Process e a Experience deixam passar o 503. Uma rota sem depósito ou com um contentor apagado dá 422, e uma rota inexistente dá 404.
- **Limite de 50 pontos:** com mais de 48 paragens (o depósito conta duas vezes), o adaptador responde 503 sem chamar o ORS, e o mapa desenha linhas retas. Fica um comentário `shortcut:` no código para dividir o pedido em partes se as rotas passarem disto com frequência. Porquê: os dados de demonstração nunca chegam perto, e dividir o pedido era código para um caso que ainda não existe.
- **Em todos os estados e perfis:** GERADA, APROVADA, EM_CURSO e CONCLUIDA, para supervisor e operador.
- **Os km e minutos não mudam:** os valores no mapa continuam a ser os guardados na geração ou no ajuste.
- **Testes:** o adaptador (com o `fetch` espiado: URL `/geojson`, `[lng, lat]`, conversão da linha, limite de 50 pontos e os casos de 503), o `CicloVidaRotas.trajeto` (ordem das paragens, depósito real, 404 e 503) e o controller da Experience (403, 400 e 503). O frontend foi verificado à mão. Não houve teste contra o ORS real.

---

Temas: [[Rotas]] · [[Backend]] · [[Decisões da Fase 3]]
