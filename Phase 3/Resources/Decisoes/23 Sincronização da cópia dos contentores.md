---
decisao: 23
data: 2026-12-07
tickets:
  - KAN-81
---

# 23. Sincronização da cópia dos contentores

*KAN-81 · 2026-12-07*

**Porquê:** a Monitorização resolve o contentor de cada leitura e calcula estados e alertas a partir da sua cópia local, a `copia_contentores` (decisões [[04 Sensor de volume mensagem, contentor e calibração|4]] e [[15 Consumidor de leituras da Monitorização|15]]). Até aqui só o seed a preenchia: um contentor criado, alterado ou removido no core, ou um sensor associado ou mudado de contentor, nunca chegava à Monitorização. Desde a KAN-55 o core publica `eventos/contentor/atualizado`.

- **Consumidor de `$share/monitorizacao/eventos/contentor/#`:** fica num módulo próprio, `SincronizacaoContentores`, com a mesma forma da ingestão de leituras e do processamento de recolhas: uma porta de repositório e um adaptador Prisma. O PUBACK só sai depois do COMMIT. Num erro da base de dados não há PUBACK e o broker volta a enviar o evento (NFR-05).
- **Criar e alterar:** um `CRIADO` ou `ALTERADO` faz upsert da zona, da localização, dos limiares, do sensor e do `sensor_associado_em`, e limpa o `removido_em`. O `nivel_atual` e a `ultima_comunicacao` nunca mudam, e a `ultima_recolha` do evento só se usa quando a linha é criada. Porquê: esses campos são medidos pela própria Monitorização (leituras e recolhas).
- **Remover:** um `REMOVIDO` preenche a nova coluna `removido_em` e tira o sensor ao contentor. A linha fica, porque as leituras e os alertas a referem (FK restrict). Um `REMOVIDO` repetido mantém a data do primeiro. O `GET /process/monitorizacao/contentores` deixa de mostrar os contentores removidos.
- **O core envia o `sensor_associado_em` no evento.** Porquê: sem ele, a Monitorização não podia rejeitar as leituras anteriores à associação (decisão [[04 Sensor de volume mensagem, contentor e calibração|4]]). Um `null` explícito limpa a data. Se o campo faltar e o sensor não mudar, mantém-se o valor que já estava na cópia; se o sensor mudar, fica `null`.
- **Um sensor está no máximo num contentor:** na mesma transação, qualquer outra linha com o mesmo `sensor_id` perde o sensor. Assim, mudar um sensor de A para B dá o mesmo resultado qualquer que seja a ordem dos dois eventos. A transação começa com um lock consultivo (`pg_advisory_xact_lock`) pelo id do sensor. Porquê: sem ele, duas réplicas a tratar ao mesmo tempo dois eventos do mesmo sensor podiam deixá-lo em dois contentores.
- **`correcao_pp`:** é aplicada quando o evento a traz. Se o sensor mudar e o evento não a trouxer, volta a 0, para a calibração de um sensor nunca passar para outro. Um evento sem `op` e sem `contentor` atualiza só o sensor e a correção, já pronto para as calibrações (UC16).
- **Validação escrita à mão, como nas leituras.** Um evento inválido é confirmado e fica numa linha JSON `evento_contentor_invalido`. Não vai para `erros/leituras`.
- **Atalhos:** os eventos trazem o estado completo e ganha o último aplicado. Sem um campo de versão, duas alterações seguidas ao mesmo contentor, tratadas por réplicas diferentes, podem ficar pela ordem errada. Os eventos perdidos durante uma paragem longa não são recuperados do core. As recolhas ainda são registadas num contentor removido.
- **Verificação no docker-compose:**
  - Um contentor criado no core apareceu na cópia.
  - Mudar o `SNS-SIM-003` para esse contentor tirou-o ao `Dumpster_03` e guardou o `sensor_associado_em`; uma leitura desse sensor ficou guardada no contentor novo.
  - Mudar o `limiar_aviso` atualizou a cópia, e remover o contentor deixou a linha com `removido_em` e fora da lista.
  - Criar um sensor novo pelo core falhou com 502. O broker nunca entrega ao core a resposta do dynamic security; é um problema anterior a esta tarefa.

---

Temas: [[Monitorização]] · [[MQTT]] · [[Base de dados]] · [[Sensores]] · [[Decisões da Fase 3]]
