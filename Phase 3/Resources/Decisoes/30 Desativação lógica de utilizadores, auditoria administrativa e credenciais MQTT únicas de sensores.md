## Decisão 30 — Desativação lógica de utilizadores, auditoria administrativa e credenciais MQTT únicas de sensores (KAN-59)

**Contexto:**
Na interface de administração (`Portátil 03`, `05` e `06`), o administrador gere utilizadores (internos e operadores de empresas externas), contentores e sensores. As contas de utilizador mantêm chaves estrangeiras históricas em `rotas` (`supervisor_id`, `operador_id`), `recolhas` (`operador_id`), `calibracoes` (`tecnico_id`) e `auditoria` (`utilizador_id`). Além disso, a criação de um sensor provisiona automaticamente um cliente no plugin *Dynamic Security* do Mosquitto (`createClient` + papel `sensor`).

**Decisão:**
1. **Sem eliminação física de utilizadores (`ativo = false`):** Não existe endpoint `DELETE /utilizadores`. A remoção de acesso faz-se exclusivamente por desativação lógica (`PATCH /utilizadores/{id}` com `ativo: false`), exigindo confirmação explícita na UI e bloqueando no backend que um administrador desative a própria conta autenticada (`sub === utilizadorId`).
2. **Trilha de auditoria (`core.auditoria`):** Todas as operações de criação, edição, ativação e desativação de utilizadores registam na mesma transação uma entrada imutável em `core.auditoria` (`utilizador_id`, `acao`, `entidade`, `entidade_id`, `data`), consultável na vista de Administração.
3. **Password MQTT *write-once* na criação de sensores:** A `mqtt_password` gerada pelo `core` para o cliente MQTT do sensor é devolvida **apenas** na resposta `201 Created` do `POST /sensores` (nunca persistida em texto limpo na base de dados nem retornada em `GET /sensores`), sendo apresentada num modal único de cópia obrigatória antes de fechar. Caso o registo no Mosquitto falhe, o `core` reverte a criação do sensor na base de dados.
4. **Remoção segura de contentores:** Antes de confirmar a eliminação de um contentor, a UI consulta `GET /contentores/{id}/dependencias` para informar se existe sensor associado (que é desassociado automaticamente) e bloquear a operação caso o contentor integre rotas ativas (`GERADA`, `APROVADA`, `EM_CURSO`) ou histórico de paragens.

**Consequências:**
- Preserva-se a integridade referencial e a rastreabilidade histórica de recolhas, rotas e calibrações mesmo após saída de colaboradores ou empresas externas.
- As credenciais MQTT dos sensores nunca ficam expostas em listagens subsequentes nem na base de dados relacional, mantendo o Mosquitto Dynamic Security como fonte única de autenticação do broker.