---
decisao: 36
data: 2026-12-09
tickets:
  - KAN-74
---

# 36. Arranque dos serviços em qualquer ordem

*KAN-74 · 2026-12-09*

**Porquê:** no Kubernetes não há `depends_on`: os pods arrancam por qualquer ordem. O core e a Monitorização esperavam pela base de dados com um initContainer `wait-db` ([[22 Migrações da base de dados no Kubernetes|22]]), que só ajudava no primeiro arranque e não fazia nada quando o PostgreSQL caía mais tarde.

- **Sem código de retry para o PostgreSQL.** Com o adapter `pg` do Prisma, o `$connect()` resolve sem chegar à base de dados (testado contra um host inalcançável: resolveu em menos de 100 ms, e só a primeira consulta falhou). O pool abre ligações por consulta, por isso cada consulta, incluindo o `SELECT 1` da readiness, já é o retry. O serviço arranca e escuta logo, e a `ready` ([[35 Sondas live e ready nos serviços do backend|35]]) decide quando recebe tráfego. Porquê: a ligação em segundo plano com backoff que estava planeada tentaria de novo uma operação que não falha. Um teste e2e com o `PrismaService` real e uma base de dados inalcançável fixa este comportamento, para que uma troca de adapter não traga de volta uma falha no arranque.
- **O `wait-db` sai do core e da Monitorização.** Substitui esse ponto da decisão 22: a readiness, com o utilizador do serviço, é o único sítio que decide quando o pod recebe tráfego.
- **A Monitorização só subscreve depois de a base de dados responder.** A `ready` só afasta o tráfego HTTP; as leituras chegam por MQTT. Ao ligar-se ao broker, a Monitorização faz a mesma verificação da base de dados e só entra nos grupos `$share` quando ela passa. Depois de uma falha tenta de novo 2 s depois (até cerca de 4 s entre verificações quando uma esgota o tempo), e uma ligação durante uma verificação não abre outra. Porquê: sem o `wait-db`, as leituras recebidas antes das migrações falhavam e ficavam sem PUBACK na sessão ([[15 Consumidor de leituras da Monitorização|15]]).
- **Atalho:** só a primeira verificação bloqueia. Uma falha da base de dados mais tarde comporta-se como antes; fica num comentário `shortcut:`.
- **O MQTT mantém o reconnect do mqtt.js, também depois de uma ligação recusada** (`reconnectOnConnackError: true` nos três serviços), e a readiness mostra se está ligado. Porquê: sem o `wait-db`, os serviços ligam-se ao broker antes de o Job `mosquitto-init` criar os seus utilizadores no dynamic security. O broker responde *Not authorized* e, por omissão, o mqtt.js deixa de tentar de vez, e o pod nunca ficava pronto. Foi o primeiro smoke test em kind que o mostrou.
- **Tarefas agendadas** (temporizador de rotas, deteção de sensores sem comunicação) ficam como estão: com a base de dados em baixo registam erros em cada execução e recuperam sozinhas.
- **O docker-compose mantém o `depends_on`.**
- **Configuração:** toda vem de variáveis de ambiente. O `dotenv/config` no serviço Prisma fica, com um comentário a dizer que só serve o `npm run start:dev` (o `.env` não entra nas imagens e o dotenv não sobrepõe variáveis já definidas).

---

Temas: [[Kubernetes]] · [[Base de dados]] · [[Monitorização]] · [[Backend]] · [[Decisões da Fase 3]]
