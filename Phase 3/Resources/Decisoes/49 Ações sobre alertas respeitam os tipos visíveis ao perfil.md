---
decisao: 49
data: 2026-12-10
tickets:
  - KAN-101
---

# 49. Ações sobre alertas respeitam os tipos visíveis ao perfil

*KAN-101 · 2026-12-10*

**Porquê:** `GET /api/v1/exp/alertas` ([[24 Endpoints REST de alertas|24]]) só mostra a cada perfil os tipos que lhe cabem: o TECNICO vê `SENSOR_SEM_COMUNICACAO` e o OPERADOR e o SUPERVISOR veem `CONTENTOR_QUASE_CHEIO` e `CONTENTOR_CHEIO`. Os `PATCH .../reconhecer` e `.../resolver` passavam o pedido à Monitorização só pelo id, sem olhar ao tipo. Como os ids são sequenciais, um técnico podia resolver um alerta de contentor cheio que nunca viu, e um operador podia resolver um alerta de sensor sem comunicação. A equipa certa nunca chegava a tratar esse alerta.

- **Verificação na Experience, com uma consulta nova:** a Monitorização ganha `GET /api/v1/process/alertas/:alertaId`, interno e protegido pelo token de serviço. Devolve o alerta na forma REST de sempre, `400` com `alertaId < 1` e `404` se o alerta não existir. Antes do `PATCH`, a Experience lê o alerta e compara o tipo com os tipos visíveis ao perfil. Porquê: a regra de perfis fica toda na Experience, e a Monitorização não passa a saber de perfis, como aconteceria se recebesse os tipos permitidos no corpo do `PATCH`. O tipo de um alerta nunca muda, por isso não há corrida entre a consulta e o `PATCH`.
- **Não existe `/exp` para a consulta:** só a Experience a usa e a API pública não cresce.
- **`403`, não `404`:** um tipo que o perfil não vê devolve `403` `Sem permissão para alterar alertas do tipo <TIPO>.`, e o `PATCH` nunca chega a ser enviado. Não há mudança de estado nem evento `alerta.atualizado`. Porquê: é o que o bilhete pede, e esconder a existência do alerta pouco adianta com ids sequenciais. Um alerta inexistente continua a dar `404` (vem da consulta e é verificado antes do perfil) e um alerta já no estado pedido continua a dar `422`.
- **Uma só regra e um só sítio:** a verificação fica no caminho comum a `reconhecer` e `resolver` e usa a mesma função de tipos por perfil que a listagem. O que um perfil vê e o que pode alterar não se podem afastar. O painel ([[33 Painel de alertas ligado à API|33]]) não muda, porque só mostra alertas visíveis e já mostra a `message` dos erros da API.
- **Testes:** no controlador da Experience, com `fetch` simulado, cada par perfil/tipo escondido dá `403` sem `PATCH`, e cada par permitido chega ao `PATCH`, depois da consulta. No controlador da Monitorização, com Prisma simulado, a consulta devolve o alerta e dá `404` e `400`.

---

Temas: [[Segurança]] · [[Monitorização]] · [[Decisões da Fase 3]]
