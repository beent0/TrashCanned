---
decisao: 36
data: 2026-12-10
tickets:
  - KAN-96
---

# 36. Zona dos contentores decidida só pelo core

*KAN-96 · 2026-12-10*

**Porquê:** o `GET /exp/contentores` junta a lista do core com os níveis da Monitorização ([[18 Nível dos contentores na API|18]]), e passava o filtro `zona` aos dois. O core casa a zona por "contém, sem maiúsculas"; a Monitorização casava por igualdade exata. Com `zona=centro`, o core devolvia os contentores do "Centro" e a Monitorização não devolvia nenhum, por isso todos apareciam sem nível. Com `estado=CRITICO` também, a lista vinha vazia, mesmo com contentores críticos no Centro.

- **Só o core decide que contentores pertencem a uma zona:** a regra continua "contém, sem maiúsculas", sem alterações. Porquê: duas regras para a mesma pergunta acabam por discordar; com uma só, isso não volta a acontecer.
- **A Experience pede todos os níveis e junta por `id`:** o pedido à Monitorização deixa de levar `zona`, tanto na lista paginada pelo core como na lista filtrada por `estado` (todos os contentores da zona no core, depois o filtro de nível na Experience). Porquê: a junção por `id` já existia; basta não filtrar do lado da Monitorização. Pedir todos os níveis em cada pedido chega à escala do projeto, e a leitura de um só contentor já o fazia.
- **O filtro `zona` sai do `GET /process/monitorizacao/contentores`:** sai do controller e do `openapi_v5.yaml`. O outro cliente, a geração de rotas no core, só usa `estado`. O `openapi_v2.yaml` fica como registo da Fase 2. Porquê: um filtro sem clientes, com uma regra diferente da do core, é a origem deste erro.
- **Testes:** unitários no `ExperienceInventarioService.listarContentores`, com o `fetch` simulado, um por cada caso do ticket: `zona=centro` devolve os contentores do Centro com o nível, e `zona=centro&estado=CRITICO` devolve só os críticos. Os dois confirmam que o pedido à Monitorização não leva `zona`. A Monitorização simulada continua a casar a zona por igualdade exata, como antes, por isso os testes falham se a Experience voltar a enviá-la. Não há teste contra PostgreSQL ([[27 Testes dos repositórios contra PostgreSQL no CI|27]]): o erro estava no pedido entre serviços, não numa consulta.

---

Temas: [[Backend]] · [[Monitorização]] · [[Decisões da Fase 3]]
