---
decisao: 52
data: 2026-12-10
tickets:
  - KAN-104
---

# 52. Remover um contentor resolve os seus alertas abertos

*KAN-104 · 2026-12-10*

**Porquê:** quando o core remove um contentor, a Monitorização recebe `contentor.atualizado` com `REMOVIDO` ([[23 Sincronização da cópia dos contentores|23]]). Marcava a cópia com `removido_em` e soltava o sensor, mas deixava abertos os alertas ATIVO e RECONHECIDO do contentor ([[17 Alertas de enchimento|17]]). Num contentor removido nunca mais chega nenhuma leitura nem recolha, por isso nada os fechava. Ficavam para sempre no painel de alertas ([[33 Painel de alertas ligado à API|33]]), e alguém tinha de resolver à mão cada alerta de um contentor que já não existe.

- **Resolver na mesma transação:** no ramo `REMOVIDO`, depois de marcar a cópia e soltar o sensor, a mesma transação resolve os alertas do contentor em `ESTADOS_ABERTOS`, com um `updateManyAndReturn`. Resolve todos os tipos, incluindo `SENSOR_SEM_COMUNICACAO`. Porquê: uma falha nunca deixa um contentor removido com alertas abertos, nem alertas resolvidos num contentor que continua lá.
- **Sem quem resolveu:** `resolvido_por_id` fica a null, como em todos os fechos automáticos (recolhas, leituras). Um alerta que já estava RESOLVIDO não é tocado e mantém quem o resolveu.
- **Publicar depois do `COMMIT`:** a `SincronizacaoContentores` passa a receber o `Publicador`. Depois de a transação confirmar, publica cada alerta resolvido em `alerta.atualizado`, com `publicarAlertas`, como o processamento das recolhas. Os painéis abertos tiram-nos logo, sem recarregar.
- **Repetições e desconhecidos:** todo o `REMOVIDO` resolve o que ainda está aberto. Um `REMOVIDO` repetido normalmente não resolve nem publica nada, e um contentor desconhecido continua a não fazer nada.
- **Falha a publicar, como nas recolhas:** o erro sobe, a mensagem MQTT fica sem confirmação e volta a ser entregue. Nessa altura os alertas já estão resolvidos, por isso esses eventos perdem-se. A lista da API fica certa ao recarregar. Tratar a falha a publicar vale para todos os que usam `publicarAlertas` e fica para outro bilhete.
- **Fora de âmbito:** reabrir alertas se um contentor removido for criado de novo, e um filtro de removidos na lista de alertas, que deixa de ser preciso.
- **Testes:** o teste do repositório com Postgres verifica que alertas ficam resolvidos e que os outros ficam como estavam. O teste unitário da sincronização, com repositório e publicador falsos, verifica que a resolução corre dentro da transação e que a publicação só acontece depois dela.

---

Temas: [[Monitorização]] · [[MQTT]] · [[Decisões da Fase 3]]
