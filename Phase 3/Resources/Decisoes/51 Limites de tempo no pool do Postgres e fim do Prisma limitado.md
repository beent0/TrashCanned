---
decisao: 51
data: 2026-12-10
tickets:
  - KAN-109
---

# 51. Limites de tempo no pool do Postgres e fim do Prisma limitado

*KAN-109 · 2026-12-10*

**Porquê:** a verificação da base de dados, partilhada pela prontidão e pela porta do consumidor da Monitorização ([[35 Sondas live e ready nos serviços do backend|35]]), corre um `SELECT 1` de cada vez. Os 2 s de espera respondem "em baixo", mas não cancelam a consulta. Depois de uma partição de rede, uma ligação pode ficar meio aberta: o socket parece vivo, mas a resposta nunca chega. Essa consulta nunca acabava e bloqueava todas as verificações seguintes. O pod ficava não pronto e a Monitorização não voltava aos grupos `$share`, mesmo depois de a rede voltar, até alguém o reiniciar. No encerramento, fechar o pool do Prisma esperava por essa ligação sem limite e podia passar os 30 s de margem ([[37 Encerramento gracioso dos serviços do backend|37]]).

- **Limites do lado do cliente, no pool do `pg`:**
  - `query_timeout` de 10 s em todas as consultas;
  - `connectionTimeoutMillis` de 5 s para abrir uma ligação;
  - TCP `keepAlive` ligado.

  Uma consulta simples que expira é devolvida ao pool com erro, e o pool deita fora a ligação. A verificação seguinte abre uma ligação nova, por isso o pod volta a ficar pronto sozinho cerca de 10 s depois de a base de dados responder. Porquê do lado do cliente: numa partição o servidor não consegue falar com o cliente, por isso o `statement_timeout` do Postgres não ajudava, e também cortaria esperas longas por locks.
- **10 s para todo o pool:** o limite vale para todas as consultas, não só para a verificação. Por isso fica bem acima das consultas normais e das esperas por `pg_advisory_xact_lock` e por linhas bloqueadas, e abaixo dos 30 s de margem. A verificação continua a responder "em baixo" ao fim de 2 s, e a guarda de uma verificação de cada vez mantém-se, mas agora liberta-se sempre em 10 s, no máximo. Dentro de uma transação interativa, o adaptador devolve a ligação sem o erro, por isso ela volta ao pool e a consulta seguinte também expira. Nada fica pendurado para sempre.
- **Fim do Prisma limitado a 5 s:** no encerramento, o `$disconnect()` passa pelo `comTimeout`, como o fim do MQTT. Ao chegar ao limite, regista `fim_prisma_forcado` e o encerramento continua; a saída do processo fecha os sockets.
- **Teste com uma ligação meio aberta a sério:** um teste com um Prisma simulado nunca chegava ao `pg`, por isso não provava nada. O novo teste com Postgres liga o `PrismaService` real à base de dados de teste através de um relay TCP que o teste pode congelar: deixa de passar bytes nos dois sentidos, sem fechar nada. Com o código antigo, a verificação nunca recuperava e o fecho ficava pendurado. Agora recupera em menos de 14 s e o fecho acaba em cerca de 5 s. Um teste e2e confirma que um `$disconnect` que nunca acaba só segura um encerramento por SIGTERM durante o limite.

---

Temas: [[Base de dados]] · [[Kubernetes]] · [[Backend]] · [[Decisões da Fase 3]]
