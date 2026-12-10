---
decisao: 50
data: 2026-12-10
tickets:
  - KAN-100
---

# 50. Reconhecer e resolver alertas com update condicional

*KAN-100 · 2026-12-10*

**Porquê:** os `PATCH .../reconhecer` e `.../resolver` da Monitorização ([[24 Endpoints REST de alertas|24]]) liam o alerta, verificavam o estado e só depois o gravavam por id, em dois passos. Se uma recolha ou uma leitura nova fechasse o alerta entre os dois, o reconhecimento voltava a pô-lo em RECONHECIDO. Um alerta RECONHECIDO conta como aberto (`ESTADOS_ABERTOS`), por isso o contentor deixava de receber alertas de enchimento novos até alguém o resolver à mão.

- **Um só `UPDATE` condicional:** `reconhecer` usa `updateManyAndReturn` só com `id` e `estado` ATIVO. `resolver` usa o mesmo com `id` e `estado` em `ESTADOS_ABERTOS`. A verificação do estado e a escrita são a mesma instrução, e o Postgres volta a avaliar a condição depois de esperar pelo bloqueio da linha. Porquê: é a forma como as leituras e as recolhas já fecham alertas, por isso todas as mudanças de estado seguem o mesmo padrão. A Monitorização também deixa de ler antes de escrever, e o caminho normal fica com uma só consulta.
- **O evento é a linha gravada:** o `alerta.atualizado` é construído a partir da linha que o `UPDATE` devolve, não de uma leitura anterior.
- **Corrida perdida dá `422`, sem evento:** se nenhuma linha mudar, lê-se o alerta só para escolher a resposta. Se não existir dá `404`, se existir dá `422` com as mensagens de sempre, e a do reconhecimento indica o estado real. Nada é publicado e o alerta fica como a base de dados o tem. Não se passou para `409`, porque o painel ([[33 Painel de alertas ligado à API|33]]) já mostra a `message` da API.
- **Validação igual:** o `400` para `utilizador_id` inválido e depois para `alertaId < 1` vem antes de qualquer consulta, pela mesma ordem de antes.
- **Teste com Postgres a sério:** um teste com Prisma simulado só conseguia verificar o `where`, não a corrida. O novo `alertas.controller.db-spec.ts` reproduz a corrida verdadeira. Uma segunda ligação resolve o alerta numa transação aberta, o `reconhecer` fica à espera do bloqueio e, depois do `COMMIT`, responde `422` com o alerta ainda RESOLVIDO. Com o código antigo, o mesmo teste acabava com o alerta em RECONHECIDO. O teste unitário com Prisma simulado cobre o `404`, o `422`, o `400` e o evento.

---

Temas: [[Monitorização]] · [[Base de dados]] · [[Decisões da Fase 3]]
