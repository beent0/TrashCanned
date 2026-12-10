---
decisao: 30
data: 2026-12-09
tickets:
  - KAN-88
---

# 30. Testes de deteção de sensores sem comunicação em PostgreSQL

*KAN-88 · 2026-12-09*

**Porquê:** na decisão [[27 Testes dos repositórios contra PostgreSQL no CI|27]], a deteção de sensores sem comunicação ([[24 Deteção de sensores sem comunicação|24]]) ficou de fora enquanto a KAN-58 estava em PR aberto. Já no `main`, o seu SQL — advisory try-lock por transação, `FOR UPDATE SKIP LOCKED` e consulta de candidatos com filtro de alertas abertos — precisava da mesma cobertura no job `backend-db`.

- **Suite `sensores.prisma-repository.db-spec.ts`:** reutiliza o helper da KAN-86 (`criarPrismaTeste`, `segurarEmTransacao`, `truncar`) e passa `decidirSemComunicacao` ao `SensoresPrismaRepository.verificar`, correndo automaticamente em `npm run test:db`.
- **Advisory try-lock (`pg_try_advisory_xact_lock(58, 1)`):** uma segunda transação que segura o lock `(58, 1)` faz `verificar` devolver `{ bloqueado: true }` sem criar alertas; várias chamadas em paralelo via `Promise.all` produzem no máximo um alerta.
- **Corrida com leituras (`FOR UPDATE SKIP LOCKED`):** uma leitura em curso que atualiza `ultima_comunicacao` dentro da janela segura o lock da linha; `verificar` salta o contentor bloqueado sem esperar e não cria falso `SENSOR_SEM_COMUNICACAO` antes nem depois do `COMMIT`, enquanto uma leitura posterior fecha o alerta aberto.
- **Consulta de candidatos e deduplicação:** valida a seleção exclusiva de contentores com `sensor_id`, a referência mais recente entre `ultima_comunicacao` e `sensor_associado_em`, a não duplicação com alertas `ATIVO`/`RECONHECIDO`, e a reabertura após `RESOLVIDO` (ignorando alertas de enchimento abertos).
- **Sem alterações ao código de produção:** tal como na decisão [[27 Testes dos repositórios contra PostgreSQL no CI|27]], apenas se acrescentaram os testes `*.db-spec.ts`.

---

Temas: [[Base de dados]] · [[Monitorização]] · [[Sensores]] · [[Decisões da Fase 3]]
