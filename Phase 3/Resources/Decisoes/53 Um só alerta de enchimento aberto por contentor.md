---
decisao: 53
data: 2026-12-10
tickets:
  - KAN-112
---

# 53. Um só alerta de enchimento aberto por contentor

*KAN-112 · 2026-12-10*

**Porquê:** cada limiar abria o seu alerta ([[17 Alertas de enchimento|17]]). Uma leitura igual ou acima do limiar crítico abria ao mesmo tempo `CONTENTOR_QUASE_CHEIO` e `CONTENTOR_CHEIO` para o mesmo contentor, e o supervisor recebia dois avisos para um só problema.

- **Escalar:** os alertas de enchimento passam a ser exclusivos. Com nível igual ou acima do crítico, abre-se só `CONTENTOR_CHEIO` (se ainda não estiver aberto) e fecha-se o `CONTENTOR_QUASE_CHEIO` aberto, quer esteja ATIVO quer RECONHECIDO. Uma leitura que salta direto para o crítico abre só `CONTENTOR_CHEIO`.
- **Sem regressão:** entre o limiar de aviso e o crítico só se abre `CONTENTOR_QUASE_CHEIO` quando não há nenhum alerta de enchimento aberto. Um `CONTENTOR_CHEIO` aberto fica aberto mesmo que o nível desça um pouco, até à recolha, como antes.
- **Fecho como os outros fechos automáticos:** o `CONTENTOR_QUASE_CHEIO` fica RESOLVIDO com `resolvido_por_id` a null, na mesma transação que cria o `CONTENTOR_CHEIO`, e é publicado em `alerta.atualizado` depois do `COMMIT`. Reutiliza o caminho que já fechava `SENSOR_SEM_COMUNICACAO`; só a regra pura `avaliarAlertas` mudou.
- **Fora da regra:** `SENSOR_SEM_COMUNICACAO` ([[24 Deteção de sensores sem comunicação|24]]) e o fecho pela recolha não mudam.
- **Sem migração:** contentores que já tinham os dois alertas abertos ficam como estão; sem mudança de schema.
- **Testes:** testes unitários da ingestão para a escalada (ATIVO e RECONHECIDO), o salto direto para o crítico e o `CHEIO` que não regride; teste com Postgres que verifica o `QUASE_CHEIO` RESOLVIDO e que `alerta.atualizado` só é publicado quando a linha já está confirmada.

---

Temas: [[Monitorização]] · [[Decisões da Fase 3]]
