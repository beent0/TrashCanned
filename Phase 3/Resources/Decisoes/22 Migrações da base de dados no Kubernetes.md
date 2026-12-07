---
decisao: 22
data: 2026-12-07
tickets:
  - KAN-85
---

# 22. Migrações da base de dados no Kubernetes

*KAN-85 · 2026-12-07*

**Porquê:** num cluster novo (k3d ou homelab) a base de dados ficava vazia: o docker-compose corre o serviço `migrate` antes do core e da Monitorização (decisão [[12 Base de dados migrações Prisma, utilizadores por serviço e seed no docker-compose|12]]), mas a base Kustomize ([[09 Manifestos Kubernetes base Kustomize|9]], [[11 Overlays Kustomize (local e homelab) e cluster k3d com um só comando|11]]) não tinha nada equivalente. Além disso, no Kubernetes os serviços ligavam-se com o superutilizador, e não com os utilizadores por serviço.

- **Um Job `migrate` na base, e não migrações em initContainers:** corre a imagem `trashcanned-migrate` com `prisma migrate deploy`, `db:roles` e o seed. Segue o padrão do Job `mosquitto-init`: `restartPolicy: OnFailure`, `backoffLimit` e `ttlSecondsAfterFinished`, para que o `kubectl apply -k` seguinte o volte a criar (o pod template de um Job é imutável). Porquê: num initContainer, as migrações e o seed corriam em cada uma das até 5 réplicas e em cada reinício.
- **Seed só no k3d:** o seed corre apenas com `DB_DEV_SEED=true`, que é o valor na base. O overlay do homelab põe-no a `false`, com um patch pelo nome da variável, por isso o homelab não recebe os utilizadores e contentores de desenvolvimento. Segue o padrão do `DYNSEC_DEV_SEED`.
- **Um utilizador da base de dados por serviço, como no docker-compose:** o Secret `trashcanned-db` ganha `CORE_DB_PASSWORD` e `MONITORIZACAO_DB_PASSWORD`. O core liga-se como `trashcanned_core` e a Monitorização como `monitorizacao_svc`. A Experience fica como estava.
- **Os pods esperam pela migração:** o core e a Monitorização têm um initContainer `wait-db` (`postgres:16-alpine`) que tenta ligar-se com o utilizador do serviço até conseguir. Porquê: esse utilizador só tem password depois do `db:roles`, que corre depois do `migrate deploy`, por isso conseguir ligar-se quer dizer que o schema já existe. Atalho: numa atualização posterior o login já funciona, e os pods novos podem arrancar um pouco antes de as migrações novas acabarem.
- **`deploy/local.sh up` espera que o Job acabe** antes de esperar pelos rollouts.
- **Homelab:** as quatro imagens, incluindo a `trashcanned-migrate`, ficam fixadas na `sha-a38da4d`. A `sha-16d87a5` era anterior às migrações Prisma e não tinha imagem de migração. As passwords dos dois utilizadores passam a estar no `.env`.
- **O `local.sh up` apaga o Job `migrate` antes do `apply`:** assim o Job é sempre criado de novo e as migrações correm em cada `up`. Porquê: um `up` repetido dentro dos 120 s do TTL podia ver o Job desaparecer entre o `apply` e o `wait`.
- **Verificação:** num cluster k3d novo, o `up` acabou sem passos à mão. O Job ficou `Complete`, a cópia tinha os 3 contentores do seed e cada serviço ligou-se com o seu utilizador. Uma leitura publicada para o SNS-SIM-001 ficou guardada, e o login com um utilizador do seed devolveu um token.

---

Temas: [[Kubernetes]] · [[Base de dados]] · [[Segurança]] · [[Decisões da Fase 3]]
