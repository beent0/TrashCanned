---
decisao: 40
data: 2026-12-10
tickets:
  - KAN-99
---

# 40. Remoção de sensores revoga as credenciais MQTT antes de apagar

*KAN-99 · 2026-12-10*

**Porquê:** na remoção de um sensor ([[18 APIs de inventario, provisionamento MQTT de sensores e eventos de contentor|18]]), o core apagava o sensor na System, depois revogava o cliente no dynamic security e só no fim publicava o contentor sem sensor. Se a revogação falhasse, o pedido respondia `502` antes de publicar. O sensor desaparecia do inventário, mas continuava a ligar-se ao broker, e a Monitorização continuava a associá-lo ao contentor e a guardar as leituras. O admin não conseguia corrigir: o sensor já não existia, por isso repetir a remoção dava `404` antes de chegar à revogação.

- **Nova ordem: revogar → apagar na System → publicar:** se a revogação falhar, nada mudou, a resposta é `502` e o admin pode repetir. Se a revogação passar e a remoção na System falhar, o erro da System passa sem alterações e nada é publicado; o sensor fica sem credenciais, e repetir o pedido termina a remoção, porque revogar um cliente que já não existe conta como sucesso. Porquê: nenhuma falha deixa uma credencial válida de um sensor que já não existe, e todas as falhas antes da publicação podem repetir-se. Substitui a primeira ideia do ticket (publicar antes de revogar, ou em `finally`), que não resolvia a credencial que ficava válida.
- **Uma mensagem `502` por passo que falha, com o seu próprio `evento` no log:**
  - revogação: `Falhou a revogação das credenciais no broker MQTT; o sensor não foi removido.` (`erro_revogar_dynsec`);
  - publicação: `Sensor removido, mas falhou a atualização do contentor na monitorização.` (`erro_publicar_contentor`).

  Porquê: o admin fica a saber se deve repetir ou o que falta. A publicação falhada não se repete com `DELETE` (dá `404`), mas o risco é pequeno: as credenciais já foram revogadas, por isso não chegam leituras, e a próxima edição do contentor volta a publicar o estado certo.
- **Sem alterações no serviço MQTT, no contrato nem no frontend:** a revogação já ignorava um cliente inexistente; o `DELETE` continua a responder `204` ou `502`, e o painel de admin já mostra a mensagem da API.
- **Testes:** unitários no `ProcessInventarioService.removerSensor`, com o `fetch` da System e o serviço MQTT simulados, a verificar a ordem das chamadas: revogação falhada (`502`, sem `DELETE` nem publicação), remoção falhada na System (erro da System, sem publicação), publicação falhada (`502` da monitorização), tudo bem (revogar, apagar, publicar) e sensor sem contentor (sem publicação). Os quatro primeiros falham com a ordem antiga.

---

Temas: [[MQTT]] · [[Segurança]] · [[Sensores]] · [[Backend]] · [[Decisões da Fase 3]]
