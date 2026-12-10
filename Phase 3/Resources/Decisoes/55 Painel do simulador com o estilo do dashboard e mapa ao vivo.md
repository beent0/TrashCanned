---
decisao: 55
data: 2026-12-10
tickets:
  - KAN-112
---

# 55. Painel do simulador com o estilo do dashboard e mapa ao vivo

*KAN-112 · 2026-12-10*

**Porquê:** o painel do simulador ([[13 Painel de controlo do simulador|13]]) tinha um estilo diferente do dashboard e não mostrava onde estão os contentores. O simulador só conhece os seus sensores e zonas ([[07 Simulador de sensores|7]]), não as coordenadas.

- **Posições pela API de parceiro:** o servidor do painel ganha `GET /contentores`, que chama `/exp/parceiro/contentores` ([[43 Câmara Municipal API de integração só de leitura (KAN-64)|43]]) com `X-API-Key` e devolve só os contentores dos sensores deste simulador (`id`, `localizacao`, `sensor_id`, `limiar_aviso`, `limiar_critico`). Porquê: a fonte de verdade continua a ser o core, sem copiar coordenadas para o `SENSORS_JSON`.
- **A chave fica no servidor:** a rota usa a mesma autenticação do painel e nenhuma resposta inclui a chave. Sem `SIM_PARCEIRO_API_KEY` ou `SIM_API_URL` responde 503 e o mapa mostra "Mapa indisponível: … em falta"; uma falha da API dá 502 com mensagem fixa. O resto do painel funciona sempre.
- **Configuração:** o docker-compose passa `SIM_PARCEIRO_API_KEY: ${PARCEIRO_API_KEY:-}` e `SIM_API_URL: http://experience:3000/api/v1`, documentados no `.env.example`. Nenhum overlay Kubernetes faz deploy do simulador, por isso nada muda lá.
- **Mapa ao vivo:** Leaflet 1.9.4 do unpkg com SRI, sem nova dependência. As posições carregam ao abrir e no botão **Atualizar**; a cor de cada marcador muda a cada leitura de `/estado`, com os limiares do contentor (80/95 se faltarem) e as mesmas cores do dashboard. A barra de nível dos sensores usa a mesma regra, para não mostrar cores diferentes do mapa. Clicar num marcador destaca a linha do sensor.
- **Estilo e layout:** os tokens visuais do dashboard passam para o CSS do painel. Barra de controlo no topo, sensores e zonas à esquerda, mapa fixo à direita; abaixo de ~1000px fica numa só coluna.
- **Fora de âmbito:** atualizar posições em tempo real e criar ou mover contentores a partir do simulador.
- **Testes:** `servidor.test.js` cobre o filtro pelos sensores do simulador, que a chave nunca sai, a autenticação e os erros sem configuração ou com a API em falha. O aspeto do painel é verificado à mão.

---

Temas: [[Simulador]] · [[Segurança]] · [[Docker]] · [[Decisões da Fase 3]]
