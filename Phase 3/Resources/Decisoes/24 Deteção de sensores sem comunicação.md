---
decisao: 24
data: 2026-12-07
tickets:
  - KAN-58
---

# 24. Deteção de sensores sem comunicação

*KAN-58 · 2026-12-07*

**Porquê:** um sensor que deixa de enviar leituras era invisível. A Monitorização só reagia às leituras que chegavam, e o contentor continuava a mostrar o último nível como se fosse atual. O UC18 ("Detetar sensor sem comunicação", ator Temporizador) e o tipo `SENSOR_SEM_COMUNICACAO` já existiam, mas nada criava o alerta.

- **Janela configurável:** `SEM_COMUNICACAO_MIN`, 15 minutos por omissão (três leituras falhadas ao ritmo real de 5 minutos). O docker-compose e o overlay local do k3d usam 2, para o modo silencioso do simulador mostrar o alerta depressa. Um valor que não seja um número positivo impede a Monitorização de arrancar, com uma mensagem clara. Porquê: um erro de configuração descobre-se no deploy, e não quando um alerta nunca aparece.
- **Que sensores:** só os contentores da cópia com `sensor_id`. A janela conta a partir da data mais recente entre a última leitura e a associação do sensor atual; sem nenhuma das duas, o contentor é ignorado. Porquê: um sensor avariado desde o início também tem de alertar, e a `ultima_comunicacao` é da linha do contentor, por isso depois de uma troca de sensor (decisão [[23 Sincronização da cópia dos contentores|23]]) seria a do sensor anterior.
- **Temporizador:** `@nestjs/schedule` 6 (a versão para o Nest 11) corre a verificação a cada minuto, ou a cada meia janela se for menos, sem execuções sobrepostas na mesma réplica.
- **Uma réplica por execução:** cada execução é uma transação que começa com `pg_try_advisory_xact_lock(58, 1)`; a réplica que não obtém o lock salta essa execução. É a versão de transação, e não o `pg_try_advisory_lock` da decisão [[02 Três deployments no Kubernetes|2]]. Porquê: com o pool de ligações do Prisma, um lock de sessão podia ser libertado noutra ligação ou ficar preso numa ligação do pool; o de transação é libertado no COMMIT ou ROLLBACK. A forma com duas chaves fica num espaço separado dos locks por sensor da decisão [[23 Sincronização da cópia dos contentores|23]].
- **Corrida com as leituras:** as linhas da cópia são lidas com `FOR UPDATE SKIP LOCKED`. Uma leitura a ser guardada nesse momento fica de fora (o sensor está a falar); uma que chegue depois espera pelo COMMIT, vê o alerta novo aberto e fecha-o.
- **Um só alerta aberto por contentor:** não se abre outro enquanto houver um `ATIVO` ou `RECONHECIDO`. Um sensor calado durante horas tem um único alerta.
- **Conteúdo do alerta:** `sensor_id` preenchido, `data` = momento da deteção e o payload `Alerta` completo em `eventos/alerta/criado`, como na decisão [[17 Alertas de enchimento|17]]. A descrição usa a hora local dos Açores (`Atlantic/Azores`, `DD-MM-AAAA HH:MM (Açores)`), por exemplo "Sensor SNS-SIM-002 (Dumpster_02) sem leituras desde 07-12-2026 23:09 (Açores) (janela de 2 min).". Um sensor sem leituras desde que foi associado diz "desde que foi associado em …". Porquê: é a hora em que os técnicos vivem; o campo `data` continua em UTC.
- **A leitura fecha o alerta:** dentro da transação da leitura, quando ela é a mais recente do contentor, os `SENSOR_SEM_COMUNICACAO` abertos passam a `RESOLVIDO` com `resolvido_por_id` a `null`, e cada um é publicado em `eventos/alerta/atualizado` depois do COMMIT. Uma leitura atrasada não fecha nada. Isto acrescenta um caso à decisão [[17 Alertas de enchimento|17]] ("só a recolha ou uma pessoa fecham um alerta"): a recolha continua a fechar só os de enchimento.
- **Alertas em tempo real por tipo:** o gateway envia `SENSOR_SEM_COMUNICACAO` só para TECNICO e `CONTENTOR_QUASE_CHEIO` / `CONTENTOR_CHEIO` só para SUPERVISOR e OPERADOR, como no `GET /exp/alertas`. Um `tipo` em falta ou desconhecido é registado e descartado. Isto muda a decisão [[20 WebSocket gateway e eventos em tempo real no dashboard|21]], onde `alerta.*` ia para os três perfis. Porquê: com alertas de sensor, a vista em tempo real e a REST passariam a mostrar coisas diferentes.
- **O estado do sensor no core não muda:** o alerta é o sinal, e o técnico decide se o sensor está `AVARIADO`. Porquê: o silêncio pode ser da rede, da energia ou do broker, e a Monitorização não tem acesso ao schema `core` (decisão [[12 Base de dados migrações Prisma, utilizadores por serviço e seed no docker-compose|12]]).
- **Testes:** a regra (janela, referência, duplicados, descrição) é código simples testado com um repositório em memória; o fecho pela leitura e o encaminhamento no gateway acrescentam testes às suas costuras. O lock, o `SKIP LOCKED`, a consulta e o temporizador não têm testes automáticos, porque a CI não tem Postgres; ficam para a KAN-86.
- **Atalhos:** um alerta aberto fica preso se o sensor mudar de contentor ou o contentor for removido (decisão [[23 Sincronização da cópia dos contentores|23]]): nenhuma leitura ou verificação volta a tocar-lhe. A primeira leitura de um sensor novo fecha o alerta do sensor anterior do mesmo contentor.
- **Verificação no docker-compose** (2 réplicas da Monitorização, janela de 2 minutos):
  - Ao silenciar o `SNS-SIM-002`, o técnico recebeu o `alerta.criado` em tempo real 146 s depois. Só uma réplica o abriu, e 70 s depois continuava a haver um só alerta.
  - Ao voltar a ligá-lo, o alerta passou a `RESOLVIDO` cerca de 1 s depois.
  - O supervisor não recebeu alertas de sensor, e o técnico não recebeu alertas de enchimento.

---

Temas: [[Monitorização]] · [[Sensores]] · [[Base de dados]] · [[Kubernetes]] · [[Decisões da Fase 3]]
