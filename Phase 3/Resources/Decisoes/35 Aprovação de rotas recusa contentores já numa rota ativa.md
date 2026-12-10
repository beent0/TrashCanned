---
decisao: 35
data: 2026-12-10
tickets:
  - KAN-95
---

# 35. Aprovação de rotas recusa contentores já numa rota ativa

*KAN-95 · 2026-12-10*

**Porquê:** a geração só exclui contentores de rotas APROVADA ou EM_CURSO; as rotas GERADA não contam ([[25 Geração de rotas com OpenRouteService e alternativa sem otimização|25]]). A aprovação ([[30 Ciclo de vida das rotas aprovar, ajustar, iniciar e registar recolhas|30]]) não voltava a verificar. Gerar a rota de hoje e a de amanhã, ambas com o `Dumpster_01`, e aprovar as duas deixava o mesmo contentor em duas rotas aprovadas. O contentor era recolhido duas vezes, e a segunda recolha fechava alertas da primeira. Isto contrariava a regra da decisão 25: "dois camiões nunca vão ao mesmo contentor".

- **A aprovação é o único ponto de controlo:** dentro da transação da aprovação, na System, lêem-se os contentores pendentes (a mesma consulta da geração: paragens por recolher em rotas EM_CURSO, ou APROVADA de hoje em diante, no dia dos Açores). Se alguma paragem da rota já estiver pendente noutra rota, a resposta é `409` e a rota fica GERADA, sem alterações. A geração e o ajuste de paragens continuam a criar só rotas GERADA, e a aprovação volta a verificá-las. Porquê: é o único passo que torna uma rota ativa, por isso um só controlo chega.
- **`409` e não `422`:** a mensagem é `Contentores já numa rota ativa: <ids>.`, pela ordem das paragens. Porquê: o pedido de aprovação não traz contentores; falha por causa do estado atual de outras rotas, o que é um conflito. O ajuste de paragens continua a responder `422`, porque aí os contentores vêm no próprio pedido.
- **A rota recusada não muda:** não se removem paragens nem se aprova o resto. O supervisor ajusta as paragens ou volta a gerar a rota. Porquê: retirar paragens sozinho mudava a rota sem o supervisor ver.
- **Lock de transação `(95, 1)`:** antes de ler os contentores pendentes, a aprovação faz `pg_advisory_xact_lock(95, 1)`, como o temporizador faz com `(28, 1)` (decisão 25). Duas aprovações ao mesmo tempo ficam em fila, e a segunda vê a rota que a primeira aprovou. Só a aprovação usa este lock. Porquê: em READ COMMITTED, sem o lock, as duas aprovações liam a mesma lista e passavam ambas.
- **Lock da linha da rota antes dos contentores:** depois do lock `(95, 1)`, a aprovação bloqueia a linha da rota (`FOR UPDATE`) e confirma que está GERADA, e só depois lê as paragens. Porquê: o ajuste de paragens também bloqueia essa linha. Sem este lock, um ajuste podia trocar as paragens entre a verificação e a aprovação, e a rota ficava aprovada com paragens que não foram verificadas. Além disso, uma rota já APROVADA ou EM_CURSO tem as próprias paragens na lista de pendentes, e assim recebe o `409` sobre o estado e não sobre os seus contentores. Os locks são sempre tomados pela mesma ordem, por isso não há deadlock.
- **Sem alterações no Process nem no frontend:** o Process passa o estado HTTP da System sem o mudar, por isso o `409` e a mensagem chegam ao cliente. O ecrã de ciclo de vida das rotas pertence à KAN-90.
- **Testes:** contra PostgreSQL ([[27 Testes dos repositórios contra PostgreSQL no CI|27]]), no `SystemRotasService.atualizar`: o cenário do ticket (rota de hoje e de amanhã com o mesmo contentor, a segunda recebe `409` e fica GERADA sem operador), uma rota APROVADA de um dia passado não bloqueia, uma rota já APROVADA recebe a mensagem de estado, uma aprovação espera pelo lock `(95, 1)` de outra em curso, e uma aprovação espera por um ajuste em curso e verifica as paragens novas. Os dois testes de concorrência falham quando o lock respetivo é retirado.

---

Temas: [[Rotas]] · [[Base de dados]] · [[Backend]] · [[Decisões da Fase 3]]
