---
decisao: 27
data: 2026-12-08
tickets:
  - KAN-86
  - KAN-88
---

# 27. Testes dos repositórios contra PostgreSQL no CI

*KAN-86 · 2026-12-08*

**Porquê:** as garantias de concorrência do backend estão no SQL e não em código testável sem base de dados: o lock da linha da cópia que serializa leituras e recolhas do mesmo contentor ([[17 Alertas de enchimento|17]]), o advisory lock que serializa a mudança de um sensor ([[23 Sincronização da cópia dos contentores|23]]) e o try-lock que deixa só uma réplica do core gerar a rota diária ([[25 Geração de rotas com OpenRouteService e alternativa sem otimização|25]]). O CI corria testes unitários e e2e sem base de dados, por isso um erro nesse SQL passava em todos os testes.

- **Âmbito: só o SQL que já está no `main`.** Ficam cobertos `guardarLeitura`, `registarRecolha`, a libertação do sensor dentro de `executar` e `gerarRotaDiaria`. A deteção de sensores sem comunicação (KAN-58) ainda está num PR aberto; os testes do seu try-lock, do `FOR UPDATE SKIP LOCKED` e da consulta de candidatos passam para a KAN-88. O temporizador de rotas é do `core`, mas entra porque é o exemplo do ticket ("só uma transação obtém o lock").
- **Script à parte, `npm run test:db`.** Os ficheiros chamam-se `*.db-spec.ts` e ficam ao lado do código. Têm uma configuração de jest própria, corrida com `--runInBand`. A expressão do `npm test` (`.spec.ts`) não os apanha, por isso os testes unitários continuam rápidos e sem base de dados.
- **Job de CI próprio, `backend-db`.** Usa um serviço `postgres:16-alpine` (a versão do docker-compose), `prisma migrate deploy` e `npm run test:db`. Corre em paralelo com o `backend`, como o job `broker`, e uma falha da base de dados aparece como job próprio. Não corre seeds nem `db:roles`.
- **Dono do esquema e tabelas vazias.** Os testes ligam-se com o utilizador que aplicou as migrações e fazem `TRUNCATE ... CASCADE` antes de cada teste. As permissões dos papéis por serviço (`monitorizacao_svc`, `trashcanned_core`) ficam fora.
- **Concorrência determinística.** Uma segunda ligação abre uma transação e segura o lock (atualiza a linha da cópia, ou toma o advisory lock). O teste verifica que a chamada do repositório fica à espera, faz COMMIT na segunda ligação e confirma o estado final. `Promise.all` de várias chamadas só se usa quando basta um invariante (um alerta por tipo, uma geração de rota). Cada teste de lock foi confirmado retirando o lock do código: o teste falha.
- **Um só helper de testes.** O helper cria o `PrismaService` real, esvazia as tabelas, segura locks numa segunda ligação e cria a cópia de contentor usada pelas suites. A KAN-88 reutiliza-o. Fica fora da build de produção.
- **Falha com aviso, nunca salta.** Sem `DATABASE_URL`, `npm run test:db` falha com uma mensagem clara. Como os testes apagam tabelas, o helper também recusa qualquer base de dados cujo nome não acabe em `_test`, para nunca esvaziar a base de desenvolvimento.
- **Locks libertados mesmo quando um teste falha.** Um `expect` falhado saltava o COMMIT da segunda ligação: o lock ficava preso e o jest não terminava. O helper fecha essas ligações no fim de cada teste.
- **Localmente, no Postgres do docker-compose.** Usa-se uma base `trashcanned_test` criada ao lado da de desenvolvimento (`createdb`). O `README.md` explica os passos.
- **Fora de âmbito:** reproduzir a KAN-83 ou testar o broker MQTT, e mudar código de produção ou SQL.

---

Temas: [[Base de dados]] · [[CI e imagens]] · [[Backend]] · [[Decisões da Fase 3]]
