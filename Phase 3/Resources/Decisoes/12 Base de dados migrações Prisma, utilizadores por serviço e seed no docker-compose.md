---
decisao: 12
data: 2026-12-05
tickets:
  - KAN-54
---

# 12. Base de dados: migrações Prisma, utilizadores por serviço e seed no docker-compose

*KAN-54 · 2026-12-05*

**Porquê:** o esquema do ERD v2 já existia em Prisma num ramo por integrar, mas o `docker compose up` não aplicava migrações nem seed e todos os serviços ligavam-se ao PostgreSQL como superutilizador. As tarefas seguintes (KAN-27, KAN-55, KAN-22) precisam de uma base de dados pronta e com a separação de schemas da arquitetura garantida pela própria base de dados.

- **Continuar no ramo do colega, com merge do `main`** (sem rebase). Porquê: o histórico já estava publicado e a autoria dos dois commits iniciais fica preservada.
- **A migração cria os papéis `trashcanned_core` e `monitorizacao_svc` sem palavra-passe**; o serviço `migrate` define-as a partir de `CORE_DB_PASSWORD` e `MONITORIZACAO_DB_PASSWORD` (com valores de desenvolvimento por omissão). Porquê: nenhuma palavra-passe fica no Git e o homelab pode mudá-las sem editar uma migração. A migração foi editada no próprio ficheiro porque nunca chegou ao `main`; quem já tinha a base de dados deste ramo tem de a recriar.
- **Cada papel só tem acesso ao seu schema, e só a dados** (`USAGE` no schema e privilégios nas tabelas, sem `CREATE`). Porquê: as migrações correm como dono dos schemas, por isso os serviços não precisam de criar objetos; o `monitorizacao_svc` recebe "permission denied" em `core`, o que cumpre a fronteira do diagrama de arquitetura sem depender da disciplina do código.
- **Serviço único `migrate` no docker-compose** que corre `npm run db:setup` (`prisma migrate deploy`, palavras-passe dos papéis e `prisma db seed`) como dono dos schemas; o `core` e o `monitorizacao` esperam por ele com `service_completed_successfully`. Porquê: uma migração falhada impede os serviços de arrancar, em vez de os deixar a consultar tabelas que não existem. A KAN-74 reutiliza o mesmo comando num Job do Kubernetes.
- **Seed em cada `up`, idempotente** (só `upsert`). Porquê: uma base de dados nova tem sempre os 3 contentores dos Açores e um utilizador por perfil, e repetir o `up` não duplica linhas.
- **`DATABASE_URL` por serviço; o `experience` não tem nenhum.** Porquê: o `experience` só chega aos dados pelas APIs do `core` e do `monitorizacao`.
- **Alvo `migrate` no Dockerfile, construído antes do `npm prune`, e publicado no GHCR pelo CI.** Porquê: mantém a CLI do Prisma só nessa imagem, sem aumentar as imagens dos serviços, e o `docker compose pull` continua a funcionar.
- **Seed e script dos papéis correm com `node` (ficheiros `.mts`), sem `ts-node`.** Porquê: o comando de seed com `ts-node` falhava ao interpretar as opções do compilador; o Node 24 executa TypeScript diretamente.
- **Mantidos do ramo do colega:** `GET /api/v1/contentores` no `core`, o proxy no `experience` e o cartão no frontend, como prova de que a cadeia experience → core → base de dados funciona. Removido o `prisma-8.md` (README gerado pelo Prisma).
- **Teste:** script local `main/deploy/compose-smoke.sh`, fora do CI: sobe a stack, verifica 3 contentores através do `experience`, a recusa do `monitorizacao_svc` em `core`, a leitura das tabelas do `monitorizacao` e que repetir o `migrate` mantém 3 contentores. Sem novos testes Jest, porque a alteração é configuração e SQL.
- **Fora do âmbito:** Kubernetes (utilizadores por serviço e Job de migrações, KAN-74; segredos, KAN-77), stack no CI (KAN-76), CRUD de contentores (KAN-55), ingestão de leituras (KAN-27), mapa (KAN-22) e hashes reais das palavras-passe no seed (KAN-26).

---

Temas: [[Base de dados]] · [[Docker]] · [[Segurança]] · [[Decisões da Fase 3]]
